// What a signed-in person takes with them from their own account (RULARK-219).
import { asc, eq, type SQL } from "drizzle-orm";
import { type Db } from "../db/client";
import { directory } from "#members";
import { accounts, sessions, spaces, users } from "#shared-tables";
import { listAgents } from "./agents";
import type { RuleRecord, Tx } from "./rules";
import type { GivenRole } from "./members";
import { NotInSpace, type Person, type Reach } from "./reach";

// What one instance keeps about a GitHub account besides what Rulark keeps (ADR 0008), which the person takes and erases
// with their account.
export interface InstanceData {
  // Whether the instance lets in this account when it is not on the allowlist.
  admits(db: Db, githubId: string): Promise<boolean>;
  data(db: Db, githubId: string): Promise<object>;
  // The address the instance writes to, when the person confirmed one.
  address(db: Db | Tx, githubId: string): Promise<string | undefined>;
  // The writes that erase it, for the transaction that erases the account. when: each one changes nothing unless this holds.
  erase(q: Tx, githubId: string, when?: SQL): PromiseLike<unknown>[];
  // Erases what of it has expired by now (RULARK-222).
  expire(db: Db, now: Date): Promise<void>;
}

// Where Rulark writes to a person: the address the instance confirmed, else the one of their sign-in.
export async function addressOf(db: Db | Tx, user: { email: string; githubId: string | null }, instance?: InstanceData): Promise<string> {
  return (instance && user.githubId ? await instance.address(db, user.githubId) : undefined) ?? user.email;
}

// Who gave a role is someone else's data.
const withoutGiver = (given: GivenRole[]) => given.map(({ role, givenAt }) => ({ role, givenAt }));

// Every column named, so that no token or secret gets in.
export async function personalData(db: Db, reach: Reach, person: Person & { userId: string }, instance?: InstanceData) {
  const { userId } = person;
  const [profile] = await db
    .select({ name: users.name, email: users.email, image: users.image, githubId: users.githubId, githubLogin: users.githubLogin, createdAt: users.createdAt, theme: users.theme, changeView: users.changeView, lastChangeView: users.lastChangeView, afterApproval: users.afterApproval, dateFormat: users.dateFormat, dailyEmail: users.dailyEmail })
    .from(users)
    .where(eq(users.id, userId));
  const signIns = await db.select({ createdAt: sessions.createdAt, expiresAt: sessions.expiresAt, ipAddress: sessions.ipAddress, userAgent: sessions.userAgent }).from(sessions).where(eq(sessions.userId, userId));
  const providers = await db.select({ provider: accounts.providerId, accountId: accounts.accountId, scope: accounts.scope, createdAt: accounts.createdAt }).from(accounts).where(eq(accounts.userId, userId));
  const memberships = await db
    .select({ id: spaces.id, space: spaces.name, joinedAt: directory.joinedAt, blockedAt: spaces.blockedAt })
    .from(directory)
    .innerJoin(spaces, eq(spaces.id, directory.spaceId))
    .where(eq(directory.userId, userId))
    .orderBy(asc(spaces.id));
  const inSpaces = [];
  for (const { id, space, joinedAt, blockedAt } of memberships) {
    // Nothing of a blocked space is read, so the file only says that the person is in it.
    if (blockedAt) {
      inSpaces.push({ space, joinedAt, blocked: true });
      continue;
    }
    const list = await reach.members.list(id).catch((error: unknown) => {
      if (error instanceof NotInSpace) return undefined;
      throw error;
    });
    // On Cloudflare the directory can still list a space that the person left.
    if (!list) continue;
    const { members } = list;
    const own = members.find((m) => m.userId === userId)!;
    const { records, products: listed } = await reach.in(id)((s) => s.overview());
    inSpaces.push({
      space,
      joinedAt,
      roles: withoutGiver(own.roles),
      products: own.products.map(({ product, roles }) => ({ product: product.prefix, roles: withoutGiver(roles) })),
      activity: records.flatMap((record) => activityOf(record, person.login)),
      connectedRepositories: listed.flatMap(({ prefix, repository }) => (repository?.connectedBy === person.login ? [{ product: prefix, repository: repository.name, at: repository.connectedAt }] : [])),
    });
  }
  const own = instance && profile!.githubId ? await instance.data(db, profile!.githubId) : {};
  return { format: "rulark.personal-data/1", profile, ...own, signInProviders: providers, sessions: signIns, agents: await listAgents(db, userId), spaces: inSpaces };
}

// What this person did to a Rule, without what others did.
function activityOf({ rule, versions }: RuleRecord, login: string) {
  const done: { rule: string; action: string; version?: number; at: Date | null }[] = [];
  const add = (by: string | null, action: string, at: Date | null, version?: number) => {
    if (by === login) done.push({ rule: rule.id, action, version, at });
  };
  for (const v of versions) {
    add(v.createdBy, "wrote a version", v.createdAt, v.number);
    add(v.approvedBy, "approved a version", v.approvedAt, v.number);
    add(v.withdrawnBy, "withdrew a version", v.withdrawnAt, v.number);
    for (const w of v.approvalWithdrawals) {
      add(w.approvedBy, "approved a version, later withdrawn", w.approvedAt, v.number);
      add(w.withdrawnBy, "withdrew an approval", w.withdrawnAt, v.number);
    }
    for (const q of v.questions) {
      add(q.askedBy, "asked a question", q.askedAt, v.number);
      add(q.answeredBy, "answered a question", q.answeredAt, v.number);
    }
  }
  for (const move of rule.moves) add(move.movedBy, `moved the Rule to ${move.to}`, move.movedAt);
  for (const take of rule.takes) {
    add(take.takenBy, "took a Delta", take.takenAt, take.toVersion);
    add(take.releasedBy, "released a Delta", take.releasedAt, take.toVersion);
    add(take.pullRequestBy, "recorded a pull request", null, take.toVersion);
  }
  add(rule.priorityBy, "set the priority", null);
  add(rule.refinement?.by ?? null, "marked for refinement", null);
  return done;
}
