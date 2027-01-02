// The agents that a person authorized, and the spaces each one reaches: the ones ticked when authorizing it, while the
// person is in them (RULARK-029).
import { and, asc, eq } from "drizzle-orm";
import type { Db } from "../db/client";
import { inChunks, together } from "#store";
import { agentSpaces, oauthAccessTokens, oauthClients, oauthConsents, oauthRefreshTokens, spaces } from "#shared-tables";
import { directory } from "#members";
import type { SpaceRef } from "./reach";

const of = (userId: string, clientId: string) => and(eq(agentSpaces.userId, userId), eq(agentSpaces.clientId, clientId));

// Whether the person allows this agent, and did so before the token was issued: an access token outlives a canceled
// authorization. issuedAt: the token's iat, in seconds.
export async function agentAllowed(db: Db, userId: string, clientId: string, issuedAt: number): Promise<boolean> {
  return allowedBefore(issuedAt, await consentsTo(db, userId, clientId));
}

export const consentsTo = (db: Db, userId: string, clientId: string) => db.select({ since: oauthConsents.createdAt }).from(oauthConsents).where(and(eq(oauthConsents.userId, userId), eq(oauthConsents.clientId, clientId)));

export const allowedBefore = (issuedAt: number, consents: { since: Date | null }[]): boolean => consents.some(({ since }) => since !== null && Math.floor(since.getTime() / 1000) <= issuedAt);

export async function reachedSpaces(db: Db, userId: string, clientId: string): Promise<number[]> {
  const rows = await db
    .select({ id: agentSpaces.spaceId })
    .from(agentSpaces)
    .innerJoin(directory, and(eq(directory.spaceId, agentSpaces.spaceId), eq(directory.userId, agentSpaces.userId)))
    .where(of(userId, clientId));
  return rows.map((row) => row.id);
}

export async function grantSpaces(db: Db, userId: string, clientId: string, ids: number[]): Promise<void> {
  const rows = ids.map((spaceId) => ({ userId, clientId, spaceId }));
  await together(db, (q) => [q.delete(agentSpaces).where(of(userId, clientId)), ...inChunks(rows).map((some) => q.insert(agentSpaces).values(some))]);
}

export interface Agent {
  clientId: string;
  name: string;
  spaces: SpaceRef[];
  // When the person first allowed it, which tells apart two apps of the same name.
  since: Date;
}

export async function listAgents(db: Db, userId: string): Promise<Agent[]> {
  const rows = await db
    .select({ clientId: oauthConsents.clientId, name: oauthClients.name, since: oauthConsents.createdAt, space: { id: spaces.id, name: spaces.name } })
    .from(oauthConsents)
    .innerJoin(oauthClients, eq(oauthClients.clientId, oauthConsents.clientId))
    .leftJoin(agentSpaces, and(eq(agentSpaces.userId, oauthConsents.userId), eq(agentSpaces.clientId, oauthConsents.clientId)))
    .leftJoin(spaces, eq(spaces.id, agentSpaces.spaceId))
    .where(eq(oauthConsents.userId, userId))
    .orderBy(asc(oauthConsents.createdAt), asc(spaces.id));
  return [...Map.groupBy(rows, (row) => row.clientId)].map(([clientId, own]) => ({ clientId, name: own[0]!.name ?? clientId, since: own[0]!.since!, spaces: own.flatMap((row) => (row.space?.id == null ? [] : [row.space])) }));
}

export async function clientName(db: Db, clientId: string): Promise<string | undefined> {
  const [client] = await db.select({ name: oauthClients.name }).from(oauthClients).where(eq(oauthClients.clientId, clientId));
  return client && (client.name ?? clientId);
}

// Refuses the agent from its next call. Without the consent, authorizing it again asks which spaces it reaches.
export async function forgetAgent(db: Db, userId: string, clientId: string): Promise<void> {
  await together(db, (q) => [
    q.delete(agentSpaces).where(of(userId, clientId)),
    ...[oauthAccessTokens, oauthRefreshTokens, oauthConsents].map((table) => q.delete(table).where(and(eq(table.userId, userId), eq(table.clientId, clientId)))),
  ]);
}
