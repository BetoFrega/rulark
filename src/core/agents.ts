// The agents that a person authorized, and the spaces each one reaches: the ones ticked when authorizing it, while the
// person is in them (RULARK-029). A permission that nobody uses, and a registration that nobody authorized, are erased
// (RULARK-299, RULARK-301).
import { and, asc, eq, lte, notInArray } from "drizzle-orm";
import type { Db } from "../db/client";
import { inChunks, together } from "#store";
import { agentSpaces, agentUses, authorizedClients, oauthAccessTokens, oauthClients, oauthConsents, oauthRefreshTokens, spaces } from "#shared-tables";
import { directory } from "#members";
import type { SpaceRef } from "./reach";

const of = (userId: string, clientId: string) => and(eq(agentSpaces.userId, userId), eq(agentSpaces.clientId, clientId));

const useOf = (userId: string, clientId: string) => and(eq(agentUses.userId, userId), eq(agentUses.clientId, clientId));

// A day in UTC, as agent_uses holds it.
const dayOf = (at: Date) => at.toISOString().slice(0, 10);

const DAY_MS = 86_400_000;
const IDLE_DAYS = 90;
const REGISTRATION_DAYS = 7;

// Undefined unless the person allows this agent, and did so before the token was issued: an access token outlives a
// canceled authorization. issuedAt: the token's iat, in seconds. lastRequest: the day of the last one recorded.
export async function agentConsent(db: Db, userId: string, clientId: string, issuedAt: number): Promise<{ lastRequest: string | null } | undefined> {
  const rows = await db
    .select({ since: oauthConsents.createdAt, lastRequest: agentUses.lastRequest })
    .from(oauthConsents)
    .leftJoin(agentUses, and(eq(agentUses.userId, oauthConsents.userId), eq(agentUses.clientId, oauthConsents.clientId)))
    .where(and(eq(oauthConsents.userId, userId), eq(oauthConsents.clientId, clientId)));
  return rows.find(({ since }) => since !== null && Math.floor(since.getTime() / 1000) <= issuedAt);
}

// Writes once a day, so most requests only read.
export async function recordAgentRequest(db: Db, userId: string, clientId: string, { lastRequest }: { lastRequest: string | null }, now = new Date()): Promise<void> {
  const day = dayOf(now);
  if (lastRequest === day) return;
  await db.insert(agentUses).values({ userId, clientId, countedFrom: day, lastRequest: day }).onConflictDoUpdate({ target: [agentUses.userId, agentUses.clientId], set: { lastRequest: day } });
}

export async function reachedSpaces(db: Db, userId: string, clientId: string): Promise<number[]> {
  const rows = await db
    .select({ id: agentSpaces.spaceId })
    .from(agentSpaces)
    .innerJoin(directory, and(eq(directory.spaceId, agentSpaces.spaceId), eq(directory.userId, agentSpaces.userId)))
    .where(of(userId, clientId));
  return rows.map((row) => row.id);
}

// The 90 days of a permission start again when the person authorizes the agent.
export async function grantSpaces(db: Db, userId: string, clientId: string, ids: number[], now = new Date()): Promise<void> {
  const rows = ids.map((spaceId) => ({ userId, clientId, spaceId }));
  const day = dayOf(now);
  await together(db, (q) => [
    q.delete(agentSpaces).where(of(userId, clientId)),
    ...inChunks(rows).map((some) => q.insert(agentSpaces).values(some)),
    q.insert(agentUses).values({ userId, clientId, countedFrom: day }).onConflictDoUpdate({ target: [agentUses.userId, agentUses.clientId], set: { countedFrom: day } }),
    q.insert(authorizedClients).values({ clientId }).onConflictDoNothing(),
  ]);
}

export interface Agent {
  clientId: string;
  name: string;
  spaces: SpaceRef[];
  // When the person first allowed it, which tells apart two apps of the same name.
  since: Date;
  // The day of its last request, as YYYY-MM-DD; undefined when it made none since it was authorized.
  lastRequest: string | undefined;
}

export async function listAgents(db: Db, userId: string): Promise<Agent[]> {
  const rows = await db
    .select({ clientId: oauthConsents.clientId, name: oauthClients.name, since: oauthConsents.createdAt, lastRequest: agentUses.lastRequest, space: { id: spaces.id, name: spaces.name } })
    .from(oauthConsents)
    .innerJoin(oauthClients, eq(oauthClients.clientId, oauthConsents.clientId))
    .leftJoin(agentUses, and(eq(agentUses.userId, oauthConsents.userId), eq(agentUses.clientId, oauthConsents.clientId)))
    .leftJoin(agentSpaces, and(eq(agentSpaces.userId, oauthConsents.userId), eq(agentSpaces.clientId, oauthConsents.clientId)))
    .leftJoin(spaces, eq(spaces.id, agentSpaces.spaceId))
    .where(eq(oauthConsents.userId, userId))
    .orderBy(asc(oauthConsents.createdAt), asc(spaces.id));
  return [...Map.groupBy(rows, (row) => row.clientId)].map(([clientId, own]) => ({ clientId, name: own[0]!.name ?? clientId, since: own[0]!.since!, lastRequest: own[0]!.lastRequest ?? undefined, spaces: own.flatMap((row) => (row.space?.id == null ? [] : [row.space])) }));
}

export async function clientName(db: Db, clientId: string): Promise<string | undefined> {
  const [client] = await db.select({ name: oauthClients.name }).from(oauthClients).where(eq(oauthClients.clientId, clientId));
  return client && (client.name ?? clientId);
}

// Refuses the agent from its next call. Without the consent, authorizing it again asks which spaces it reaches.
export async function forgetAgent(db: Db, userId: string, clientId: string): Promise<void> {
  await together(db, (q) => [
    q.delete(agentSpaces).where(of(userId, clientId)),
    q.delete(agentUses).where(useOf(userId, clientId)),
    ...[oauthAccessTokens, oauthRefreshTokens, oauthConsents].map((table) => q.delete(table).where(and(eq(table.userId, userId), eq(table.clientId, clientId)))),
  ]);
}

// Cancels every permission whose agent made no request for more than 90 days, counted again from each authorization. What was done through the agent stays.
export async function forgetIdleAgents(db: Db, now = new Date()): Promise<void> {
  const oldest = dayOf(new Date(now.getTime() - IDLE_DAYS * DAY_MS));
  const consents = await db
    .select({ userId: oauthConsents.userId, clientId: oauthConsents.clientId, since: oauthConsents.createdAt, countedFrom: agentUses.countedFrom, lastRequest: agentUses.lastRequest })
    .from(oauthConsents)
    .leftJoin(agentUses, and(eq(agentUses.userId, oauthConsents.userId), eq(agentUses.clientId, oauthConsents.clientId)));
  for (const { userId, clientId, since, countedFrom, lastRequest } of consents) {
    // The later of the two days. A consent with neither counts from when it was given.
    const last = [countedFrom, lastRequest].filter((day) => day !== null).sort().at(-1) ?? (since && dayOf(since));
    if (userId && last && last < oldest) await forgetAgent(db, userId, clientId);
  }
}

// Erases the registrations older than 7 days that nobody ever authorized. One whose permission was canceled since stays,
// so its agent can ask again. A consent given while a deploy was under way may lack its authorized_clients row.
export async function eraseUnauthorizedClients(db: Db, now = new Date()): Promise<void> {
  await db.delete(oauthClients).where(
    and(
      lte(oauthClients.createdAt, new Date(now.getTime() - REGISTRATION_DAYS * DAY_MS)),
      notInArray(oauthClients.clientId, db.select({ id: authorizedClients.clientId }).from(authorizedClients)),
      notInArray(oauthClients.clientId, db.select({ id: oauthConsents.clientId }).from(oauthConsents)),
    ),
  );
}
