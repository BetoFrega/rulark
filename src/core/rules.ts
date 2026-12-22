import { and, asc, eq, ne, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { rules, ruleVersions } from "../db/schema";

export const ruleStatuses = ["pending", "approved"] as const;
export type RuleStatus = (typeof ruleStatuses)[number];

export interface RuleVersion {
  number: number;
  sentence: string;
  examples: string[];
  reason: string | null;
  approvedAt: Date | null;
  approvedBy: string | null;
  // A withdrawn version was pending and never took effect; it stays in the history.
  withdrawnAt: Date | null;
}

export interface Rule {
  id: string;
  area: string;
  status: RuleStatus;
  approved: RuleVersion | null;
  pending: RuleVersion | null;
}

export interface RuleSummary {
  id: string;
  area: string;
  sentence: string;
  status: RuleStatus;
}

export interface NewRule {
  area: string;
  sentence: string;
  examples?: string[];
  reason?: string;
  // A caller that retries passes the same key and gets the Rule the first call created.
  idempotencyKey?: string;
}

// Fields left out keep their value; an empty examples list clears the examples, and null clears the reason.
export interface RuleChange {
  sentence?: string;
  examples?: string[];
  reason?: string | null;
}

export type VersionContent = Pick<RuleVersion, "sentence" | "examples" | "reason">;

// What changed from one version to another; null where a field is unchanged. Examples are an
// ordered list (ADR 0002), so a reorder is a change too.
export interface Delta {
  sentence: { from: string; to: string } | null;
  examples: { from: string[]; to: string[] } | null;
  reason: { from: string | null; to: string | null } | null;
}

// An approved or withdrawn version, with the Delta from the approved version it replaced or would have
// replaced; comparedWith and delta are null for the first approved version.
export interface HistoryEntry {
  version: RuleVersion;
  comparedWith: number | null;
  delta: Delta | null;
}

export class InvalidRule extends Error {}
export class RuleNotFound extends Error {
  constructor(id: string) {
    super(`${id} does not exist`);
  }
}
export class PendingChanged extends Error {
  constructor(readonly ruleId: string) {
    super(`The pending version of ${ruleId} changed after it was reviewed`);
  }
}
export class NothingToApprove extends Error {
  constructor(readonly ruleId: string) {
    super(`${ruleId} has no pending version to approve`);
  }
}

export function formatRuleId(n: number): string {
  return `RULE-${String(n).padStart(3, "0")}`;
}

// Rule numbers are PostgreSQL integer keys; a larger number cannot name a Rule.
const MAX_RULE_NUMBER = 2_147_483_647;

function parseRuleId(id: string): number {
  const match = /^RULE-(\d+)$/i.exec(id.trim());
  if (!match) throw new InvalidRule(`${id} is not a Rule id. Rule ids look like RULE-001; list_rules shows existing ids.`);
  const n = Number(match[1]);
  if (n > MAX_RULE_NUMBER) throw new RuleNotFound(id);
  return n;
}

function required(value: string, field: string, hint = ""): string {
  const trimmed = value.trim();
  if (!trimmed) throw new InvalidRule(`${field} must not be blank${hint}`);
  return trimmed;
}

function requiredExamples(examples: string[]): string[] {
  return examples.map((e, i) => required(e, `example ${i + 1}`));
}

export async function createRule(db: Db, input: NewRule): Promise<Rule> {
  const area = required(input.area, "area");
  const content = {
    sentence: required(input.sentence, "sentence"),
    examples: requiredExamples(input.examples ?? []),
    reason: input.reason === undefined ? null : required(input.reason, "reason"),
  };
  const key = input.idempotencyKey === undefined ? null : required(input.idempotencyKey, "idempotency key");

  const ruleNumber = await db.transaction(async (tx) => {
    // Creations with the same key, and creations and changes in the same Area, run one at a time, so the
    // checks below see each other. The key's lock comes first in every caller.
    await tx.execute(
      key
        ? sql`select pg_advisory_xact_lock(hashtext(${"key:" + key})), pg_advisory_xact_lock(hashtext(${"area:" + area}))`
        : sql`select pg_advisory_xact_lock(hashtext(${"area:" + area}))`,
    );

    if (key) {
      const [existing] = await tx.select({ id: rules.id }).from(rules).where(eq(rules.idempotencyKey, key));
      if (existing) {
        const { rule, versions } = await load(tx, formatRuleId(existing.id));
        if (rule.area === area && sameContent(versions[0]!, content)) return existing.id;
        throw new InvalidRule(
          `The idempotency key ${key} already created ${rule.id}, in another Area or with different content. Use a new key for a new Rule.`,
        );
      }
    }
    await refuseDuplicate(tx, area, content.sentence);

    const [rule] = await tx.insert(rules).values({ area, idempotencyKey: key }).returning({ id: rules.id });
    await tx.insert(ruleVersions).values({ ruleId: rule!.id, number: 1, ...content });
    return rule!.id;
  });
  return getRule(db, formatRuleId(ruleNumber));
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// Two Rules in one Area must not say the same thing. Compares with each other Rule's sentence in effect and its
// pending one, not with superseded versions. Callers hold the Area's advisory lock.
async function refuseDuplicate(tx: Tx, area: string, sentence: string, except?: number): Promise<void> {
  const [duplicate] = await tx
    .select({ id: rules.id })
    .from(rules)
    .innerJoin(ruleVersions, eq(ruleVersions.ruleId, rules.id))
    .where(
      and(
        eq(rules.area, area),
        eq(ruleVersions.sentence, sentence),
        except === undefined ? undefined : ne(rules.id, except),
        sql`((${ruleVersions.approvedAt} is null and ${ruleVersions.withdrawnAt} is null) or ${ruleVersions.number} = (select max(w.number) from ${ruleVersions} w where w.rule_id = ${ruleVersions.ruleId} and w.approved_at is not null))`,
      ),
    )
    .limit(1);
  if (duplicate) {
    throw new InvalidRule(
      `${formatRuleId(duplicate.id)} in Area ${area} already has this sentence. Change that Rule with change_rule, or write a different sentence.`,
    );
  }
}

function isPending(version: RuleVersion): boolean {
  return version.approvedAt === null && version.withdrawnAt === null;
}

// isPending in SQL, on a rule_versions row aliased v.
const pendingRow = sql`v.approved_at is null and v.withdrawn_at is null`;

const versionColumns = {
  number: ruleVersions.number,
  sentence: ruleVersions.sentence,
  examples: ruleVersions.examples,
  reason: ruleVersions.reason,
  approvedAt: ruleVersions.approvedAt,
  approvedBy: ruleVersions.approvedBy,
  withdrawnAt: ruleVersions.withdrawnAt,
};

// Reads a Rule and all its versions. With lock, the Rule's row stays locked until the transaction ends, so
// changes and approvals of one Rule run one at a time.
async function load(q: Db | Tx, id: string, { lock = false } = {}): Promise<{ rule: Rule; versions: RuleVersion[] }> {
  const ruleNumber = parseRuleId(id);
  const query = q.select().from(rules).where(eq(rules.id, ruleNumber));
  const [row] = lock ? await query.for("update") : await query;
  if (!row) throw new RuleNotFound(id);

  const versions = await q
    .select(versionColumns)
    .from(ruleVersions)
    .where(eq(ruleVersions.ruleId, ruleNumber))
    .orderBy(asc(ruleVersions.number));
  return { rule: toRule(row, versions), versions };
}

// versions: all versions of the Rule, oldest first.
function toRule(row: { id: number; area: string }, versions: RuleVersion[]): Rule {
  const pending = versions.find(isPending) ?? null;
  const approved = versions.filter((v) => v.approvedAt !== null).at(-1) ?? null;
  return { id: formatRuleId(row.id), area: row.area, status: pending ? "pending" : "approved", approved, pending };
}

export async function getRule(db: Db, id: string): Promise<Rule> {
  return (await load(db, id)).rule;
}

// The history lists approved and withdrawn versions, newest first.
export async function getRuleWithHistory(db: Db, id: string): Promise<{ rule: Rule; history: HistoryEntry[] }> {
  const { rule, versions } = await load(db, id);
  const history: HistoryEntry[] = [];
  let lastApproved: RuleVersion | null = null;
  for (const version of versions) {
    if (isPending(version)) continue;
    history.push({ version, comparedWith: lastApproved?.number ?? null, delta: lastApproved && delta(lastApproved, version) });
    if (version.approvedAt !== null) lastApproved = version;
  }
  return { rule, history: history.reverse() };
}

export function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((e, i) => e === b[i]);
}

function sameContent(a: VersionContent, b: VersionContent): boolean {
  return a.sentence === b.sentence && a.reason === b.reason && sameList(a.examples, b.examples);
}

// See RuleChange for how fields are kept or cleared. On an approved Rule this creates a pending version and
// readers keep the approved one; an existing pending version is replaced.
export async function changeRule(db: Db, id: string, change: RuleChange): Promise<Rule> {
  return db.transaction(async (tx) => {
    const { rule, versions } = await load(tx, id, { lock: true });
    const current = (rule.pending ?? rule.approved)!;
    const next = {
      sentence: change.sentence === undefined ? current.sentence : required(change.sentence, "sentence"),
      examples: change.examples === undefined ? current.examples : requiredExamples(change.examples),
      reason: change.reason === undefined ? current.reason : change.reason === null ? null : required(change.reason, "reason", "; pass null to remove it"),
    };
    if (rule.approved && sameContent(rule.approved, next)) {
      throw new InvalidRule(
        rule.pending
          ? `This change matches the approved version of ${rule.id}. The pending v${rule.pending.number} stays until a person approves it in the Rulark web app; change it again to replace it.`
          : `This change matches the approved version of ${rule.id}, so there is nothing to change.`,
      );
    }

    const ruleNumber = parseRuleId(rule.id);
    if (next.sentence !== current.sentence) {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"area:" + rule.area}))`);
      await refuseDuplicate(tx, rule.area, next.sentence, ruleNumber);
    }
    if (rule.pending) {
      await tx
        .update(ruleVersions)
        .set(next)
        .where(and(eq(ruleVersions.ruleId, ruleNumber), eq(ruleVersions.number, rule.pending.number)));
    } else {
      const latest = Math.max(...versions.map((v) => v.number));
      await tx.insert(ruleVersions).values({ ruleId: ruleNumber, number: latest + 1, ...next });
    }
    return (await load(tx, rule.id)).rule;
  });
}

export function delta(from: VersionContent, to: VersionContent): Delta {
  return {
    sentence: from.sentence === to.sentence ? null : { from: from.sentence, to: to.sentence },
    examples: sameList(from.examples, to.examples) ? null : { from: from.examples, to: to.examples },
    reason: from.reason === to.reason ? null : { from: from.reason, to: to.reason },
  };
}

// Approval happens only in the web app (slice 1); no MCP tool calls this. The approver passes the content
// they reviewed, so a pending version replaced after they opened it is not approved in their name.
export async function approveRule(db: Db, id: string, { by, reviewed }: { by: string; reviewed: VersionContent | undefined }): Promise<Rule> {
  const approver = required(by, "approver");
  return db.transaction(async (tx) => {
    const { rule } = await load(tx, id, { lock: true });
    if (!rule.pending) throw new NothingToApprove(rule.id);
    if (!reviewed || !sameContent(rule.pending, reviewed)) throw new PendingChanged(rule.id);
    await tx
      .update(ruleVersions)
      .set({ approvedAt: sql`now()`, approvedBy: approver })
      .where(and(eq(ruleVersions.ruleId, parseRuleId(rule.id)), eq(ruleVersions.number, rule.pending.number)));
    return (await load(tx, rule.id)).rule;
  });
}

// Ends a pending change without approving it: the approved version stays in effect, and the withdrawn version
// stays in the history. A Rule never approved has no version to fall back to, so it is refused.
export async function withdrawPending(db: Db, id: string): Promise<Rule> {
  return db.transaction(async (tx) => {
    const { rule } = await load(tx, id, { lock: true });
    if (!rule.approved) {
      throw new InvalidRule(`${rule.id} was never approved, so there is no approved version to go back to. Change it with change_rule instead.`);
    }
    if (!rule.pending) throw new InvalidRule(`${rule.id} has no pending change to withdraw.`);
    await tx
      .update(ruleVersions)
      .set({ withdrawnAt: sql`now()` })
      .where(and(eq(ruleVersions.ruleId, parseRuleId(rule.id)), eq(ruleVersions.number, rule.pending.number)));
    return (await load(tx, rule.id)).rule;
  });
}

export async function listAreas(db: Db): Promise<string[]> {
  const rows = await db.selectDistinct({ area: rules.area }).from(rules).orderBy(asc(rules.area));
  return rows.map((r) => r.area);
}

// Every Rule with the full text of its approved and pending versions, by Area and then by id.
export async function listFullRules(db: Db): Promise<Rule[]> {
  const rows = await db
    .select({ rule: { id: rules.id, area: rules.area }, version: versionColumns })
    .from(rules)
    .innerJoin(ruleVersions, eq(ruleVersions.ruleId, rules.id))
    .orderBy(asc(rules.area), asc(rules.id), asc(ruleVersions.number));
  const byRule = Map.groupBy(rows, (r) => r.rule.id);
  return [...byRule.values()].map((group) => toRule(group[0]!.rule, group.map((r) => r.version)));
}

export async function listRules(db: Db, filter: { area?: string } = {}): Promise<RuleSummary[]> {
  // Readers get the rule in effect: the latest approved sentence, or the pending one for a Rule never approved.
  // "rules"."id" is written out: Drizzle renders ${rules.id} as a bare "id" here, which would bind to v.id.
  const rows = await db
    .select({
      id: rules.id,
      area: rules.area,
      sentence: sql<string>`coalesce(
        (select v.sentence from ${ruleVersions} v where v.rule_id = "rules"."id" and v.approved_at is not null order by v.number desc limit 1),
        (select v.sentence from ${ruleVersions} v where v.rule_id = "rules"."id" and ${pendingRow}))`,
      pending: sql<boolean>`exists (select 1 from ${ruleVersions} v where v.rule_id = "rules"."id" and ${pendingRow})`,
    })
    .from(rules)
    .where(filter.area ? eq(rules.area, filter.area) : undefined)
    .orderBy(asc(rules.id));
  return rows.map((r) => ({
    id: formatRuleId(r.id),
    area: r.area,
    sentence: r.sentence,
    status: r.pending ? "pending" : "approved",
  }));
}
