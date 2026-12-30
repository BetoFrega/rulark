// What a signed-in person does with their own account: sees and disconnects their agents (RULARK-221) and takes their data (RULARK-219).
import { and, asc, eq } from "drizzle-orm";
import { atomically, type Db } from "../db/client";
import { accounts, oauthAccessTokens, oauthClients, oauthConsents, oauthRefreshTokens, sessions, spaceMembers, spaces, users } from "../db/schema";
import type { RuleRecord } from "./rules";
import type { GivenRole } from "./members";
import { type Person, reachOf } from "./spaces";
import type { Encryption } from "./texts";

export interface Agent {
  clientId: string;
  // The name the agent gave when it registered.
  name: string;
  allowedAt: Date | null;
}

export async function listAgents(db: Db, userId: string): Promise<Agent[]> {
  const rows = await db
    .select({ clientId: oauthConsents.clientId, name: oauthClients.name, allowedAt: oauthConsents.createdAt })
    .from(oauthConsents)
    .innerJoin(oauthClients, eq(oauthClients.clientId, oauthConsents.clientId))
    .where(eq(oauthConsents.userId, userId))
    .orderBy(asc(oauthConsents.createdAt));
  const byClient = new Map(rows.map((r) => [r.clientId, { ...r, name: r.name ?? r.clientId }]));
  return [...byClient.values()];
}

// Who gave a role is someone else's data.
const withoutGiver = (given: GivenRole[]) => given.map(({ role, givenAt }) => ({ role, givenAt }));

export async function clientName(db: Db, clientId: string): Promise<string | undefined> {
  const [client] = await db.select({ name: oauthClients.name }).from(oauthClients).where(eq(oauthClients.clientId, clientId));
  return client && (client.name ?? clientId);
}

export async function disconnectAgent(db: Db, userId: string, clientId: string): Promise<void> {
  await atomically(db, async (tx) => {
    for (const table of [oauthAccessTokens, oauthRefreshTokens, oauthConsents]) {
      await tx.delete(table).where(and(eq(table.userId, userId), eq(table.clientId, clientId)));
    }
  });
}

// An access token outlives a disconnection, so each request checks that the person still allows the agent, and that the token is not from
// before they last allowed it. issuedAt: the token's iat, in seconds.
export async function agentAllowed(db: Db, userId: string, clientId: string, issuedAt: number): Promise<boolean> {
  const consents = await db
    .select({ allowedAt: oauthConsents.createdAt })
    .from(oauthConsents)
    .where(and(eq(oauthConsents.userId, userId), eq(oauthConsents.clientId, clientId)));
  return consents.some(({ allowedAt }) => allowedAt === null || Math.floor(allowedAt.getTime() / 1000) <= issuedAt);
}

// Every column named, so that no token or secret gets in.
export async function personalData(db: Db, person: Person & { userId: string }, encryption?: Encryption) {
  const { userId } = person;
  const [profile] = await db
    .select({ name: users.name, email: users.email, image: users.image, githubId: users.githubId, githubLogin: users.githubLogin, createdAt: users.createdAt })
    .from(users)
    .where(eq(users.id, userId));
  const signIns = await db.select({ createdAt: sessions.createdAt, expiresAt: sessions.expiresAt, ipAddress: sessions.ipAddress, userAgent: sessions.userAgent }).from(sessions).where(eq(sessions.userId, userId));
  const providers = await db.select({ provider: accounts.providerId, accountId: accounts.accountId, scope: accounts.scope, createdAt: accounts.createdAt }).from(accounts).where(eq(accounts.userId, userId));
  const memberships = await db
    .select({ id: spaces.id, space: spaces.name, joinedAt: spaceMembers.joinedAt })
    .from(spaceMembers)
    .innerJoin(spaces, eq(spaces.id, spaceMembers.spaceId))
    .where(eq(spaceMembers.userId, userId))
    .orderBy(asc(spaces.id));
  const reach = reachOf(db, person, "web", encryption);
  const inSpaces = [];
  for (const { id, space, joinedAt } of memberships) {
    const { members } = await reach.members.list(id);
    const own = members.find((m) => m.userId === userId)!;
    const { records, listed } = await reach.in(id)(async (s) => ({ records: await s.listRuleRecords(), listed: await s.listProducts() }));
    inSpaces.push({
      space,
      joinedAt,
      roles: withoutGiver(own.roles),
      products: own.products.map(({ product, roles }) => ({ product: product.prefix, roles: withoutGiver(roles) })),
      activity: records.flatMap((record) => activityOf(record, person.login)),
      connectedRepositories: listed.flatMap(({ prefix, repository }) => (repository?.connectedBy === person.login ? [{ product: prefix, repository: repository.name, at: repository.connectedAt }] : [])),
    });
  }
  return { format: "rulark.personal-data/1", profile, signInProviders: providers, sessions: signIns, agents: await listAgents(db, userId), spaces: inSpaces };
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
