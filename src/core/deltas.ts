import { and, eq, isNull } from "drizzle-orm";
import { deltaTakes, productRepositories, rules } from "#space-tables";
import { now } from "#store";
import { findProduct } from "./products";
import { type Actor, type Delta, delta, InvalidRule, latestApproved, load, loadAll, priorities, type Priority, releasePlace, required, requireActive, type Rule, type RuleRecord, type RuleVersion, type Take } from "./rules";
import { type SpaceDb, transaction } from "./texts";

// The approved change of a Rule that nobody has taken, which someone still has to build.
export interface UntakenDelta {
  ruleId: string;
  area: string;
  priority: Priority;
  // null when nobody took any version of the Rule yet: the Delta runs from nothing.
  fromVersion: number | null;
  toVersion: number;
  target: RuleVersion;
  // What toVersion waits for before it takes effect; empty when it is in effect.
  waitingFor: string[];
  changes: Delta | null;
  // Why the Rule changed, for each approved version the Delta covers that recorded a reason, oldest first.
  changeReasons: { version: number; reason: string }[];
  // Who holds fromVersion while it may still be under way; null otherwise.
  holder: Pick<Take, "takenBy" | "takenVia" | "takenAt" | "pullRequest"> | null;
}

function held(rule: Rule): Take[] {
  return rule.takes.filter((t) => t.releasedAt === null);
}

// Takes only go forward and releases only backward, so the held take with the highest version is the last one.
function lastHeld(rule: Rule): Take | undefined {
  return held(rule).sort((a, b) => a.toVersion - b.toVersion).at(-1);
}

// From the last version someone took to the latest approved one, in effect or waiting, or null when there is nothing left to take, as in
// an archived Rule.
export function untakenRange(rule: Rule): { from: number | null; to: number } | null {
  if (rule.place !== "active") return null;
  const from = lastHeld(rule)?.toVersion ?? null;
  const to = latestApproved(rule)?.number ?? 0;
  return to > (from ?? 0) ? { from, to } : null;
}

// Only a connected repository can say that a version is Merged, and a later one Merged replaced the work on an earlier one.
function holderUnderWay(rule: Rule, from: number | null, connected: boolean): UntakenDelta["holder"] {
  const take = held(rule).find((t) => t.toVersion === from);
  if (!connected || !take || (rule.marks.merged?.version ?? 0) >= take.toVersion) return null;
  const { takenBy, takenVia, takenAt, pullRequest } = take;
  return { takenBy, takenVia, takenAt, pullRequest };
}

function untakenDelta({ rule, versions }: RuleRecord, connected: boolean): UntakenDelta | null {
  const range = untakenRange(rule);
  if (!range) return null;
  const { from, to } = range;
  const before = versions.find((v) => v.number === from);
  const covered = versions.filter((v) => v.approvedAt !== null && v.number > (from ?? 0));
  return {
    ruleId: rule.id,
    area: rule.area,
    priority: rule.priority,
    fromVersion: from,
    toVersion: to,
    target: latestApproved(rule)!,
    waitingFor: rule.waitingFor,
    changes: before ? delta(before, latestApproved(rule)!) : null,
    changeReasons: covered.flatMap((v) => (v.changeReason === null ? [] : [{ version: v.number, reason: v.changeReason }])),
    holder: holderUnderWay(rule, from, connected),
  };
}

// Most urgent first, and within a priority in the order the Rules were created.
export async function listUntakenDeltas(db: SpaceDb, product: string | undefined): Promise<UntakenDelta[]> {
  const { id } = await findProduct(db, product);
  const connected = (await db.select().from(productRepositories).where(eq(productRepositories.productId, id))).length > 0;
  const deltas = (await loadAll(db, eq(rules.productId, id))).flatMap((record) => untakenDelta(record, connected) ?? []);
  return deltas.sort((a, b) => priorities.indexOf(a.priority) - priorities.indexOf(b.priority));
}

// version is where the Delta the caller read ends, so an approval since then is not taken unseen.
export async function takeDelta(db: SpaceDb, id: string, { version, by, via }: Actor & { version: number }): Promise<Rule> {
  return transaction(db, async (tx) => {
    const { row, rule } = await load(tx, id, { lock: true });
    requireActive(rule);
    const holder = held(rule).find((t) => (t.fromVersion ?? 0) < version && version <= t.toVersion);
    if (holder) throw new InvalidRule(`${holder.takenBy} already took the Delta of ${rule.id} up to v${holder.toVersion}.`);
    const range = untakenRange(rule);
    if (range?.to !== version) {
      throw new InvalidRule(
        range
          ? `The Delta nobody took on ${rule.id} goes up to v${range.to}, not v${version}. Read it with list_deltas before you take it.`
          : `${rule.id} has no approved v${version}, so there is no Delta to take.`,
      );
    }
    await tx.insert(deltaTakes).values({ ruleId: row, fromVersion: range.from, toVersion: version, takenBy: by, takenVia: via });
    return (await load(tx, rule.id)).rule;
  });
}

// The last pull request recorded for a taken Delta is the one that counts.
export async function recordPullRequest(db: SpaceDb, id: string, input: Actor & { version: number; pullRequest: string }): Promise<Rule> {
  const address = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*(?=$|[/?#])/i.exec(input.pullRequest.trim())?.[0];
  if (!address) throw new InvalidRule(`${input.pullRequest} is not the address of a GitHub pull request, such as https://github.com/owner/name/pull/12.`);
  return transaction(db, async (tx) => {
    const { row, rule } = await load(tx, id, { lock: true });
    const take = held(rule).find((t) => t.toVersion === input.version);
    if (!take) {
      throw new InvalidRule(`Nobody holds a Delta of ${rule.id} up to v${input.version}. Take it with take_delta before you record its pull request.`);
    }
    // Recording the same one again changes nothing, so who recorded it stays.
    if (take.pullRequest === address) return rule;
    await tx.update(deltaTakes).set({ pullRequest: address, pullRequestBy: input.by, pullRequestVia: input.via }).where(heldTake(row, input.version));
    return (await load(tx, rule.id)).rule;
  });
}

function heldTake(row: number, toVersion: number) {
  return and(eq(deltaTakes.ruleId, row), eq(deltaTakes.toVersion, toVersion), isNull(deltaTakes.releasedAt));
}

// The person who releases a Delta need not be the one who took it. The latest one goes first: an earlier one alone would leave a gap
// that the Delta up to the latest approved version cannot cover.
export async function releaseDelta(db: SpaceDb, id: string, input: Actor & { version: number; reason: string }): Promise<Rule> {
  const reason = required(input.reason, "reason");
  return transaction(db, async (tx) => {
    const { row, rule } = await load(tx, id, { lock: true });
    if (!held(rule).some((t) => t.toVersion === input.version)) {
      throw new InvalidRule(`Nobody holds a Delta of ${rule.id} up to v${input.version}, so there is nothing to release.`);
    }
    const last = lastHeld(rule)!;
    if (last.toVersion !== input.version) {
      throw new InvalidRule(`${last.takenBy} holds a later Delta of ${rule.id}, up to v${last.toVersion}. Release that one first.`);
    }
    await tx
      .update(deltaTakes)
      .set({ releasedAt: now(), releasedBy: input.by, releasedVia: input.via, releaseReason: await tx.texts.seal(reason, releasePlace(row)) })
      .where(heldTake(row, input.version));
    return (await load(tx, rule.id)).rule;
  });
}
