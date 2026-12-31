// Who is in a space, their roles and its invites. PostgreSQL keeps them for every space in shared tables with a column for
// the space; in SQLite they are in the space's own database, which sqlite-members.ts says.
import { and, arrayContained, arrayContains, asc, desc, eq, gt, inArray, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { atomically, type Db, type Tx } from "./client";
import { fromNow } from "./postgres-store";
import { spaceInvites, spaceMembers, users } from "./schema";

export { productMembers, productRoles, spaceInvites, spaceMembers, spaceRoles } from "./schema";

// Which spaces each person is in, for what reads across spaces.
export { spaceMembers as directory } from "./schema";

export const memberKey = () => [spaceMembers.spaceId, spaceMembers.userId];

type Spaced = { spaceId: PgColumn };

export const ofSpace = (table: Spaced, space: number): SQL | undefined => eq(table.spaceId, space);
export const sameSpace = (table: Spaced, other: Spaced): SQL | undefined => eq(table.spaceId, other.spaceId);
export const spaceColumn = (space: number) => ({ spaceId: space });

export const loginOf = sql<string>`coalesce(${users.githubLogin}, ${users.name})`;

// The people with these ids, by login.
export function peopleById(shared: Db | Tx, ids: string[]): Promise<{ userId: string; login: string }[]> {
  return shared.select({ userId: users.id, login: loginOf }).from(users).where(inArray(users.id, ids)).orderBy(asc(sql`lower(${loginOf})`), asc(users.id));
}

export const invitesOnlyWithin = (products: number[]) => arrayContained(spaceInvites.productIds, products);
export const invitesWith = (product: number) => arrayContains(spaceInvites.productIds, [product]);

export interface Change {
  // The space's tables, and the shared ones.
  tx: Tx;
  shared: Db | Tx;
  // For what may happen only once the change to the space is committed.
  after: (step: () => Promise<void>) => void;
}

// One transaction holds both here, so what comes after is part of it.
export function changing<T>(db: Db, _space: number | undefined, work: (change: Change) => Promise<T>): Promise<T> {
  return atomically(db, async (tx) => {
    const steps: (() => Promise<void>)[] = [];
    const result = await work({ tx, shared: tx, after: (step) => steps.push(step) });
    for (const step of steps) await step();
    return result;
  });
}

// The directory that leads from a person to their spaces is the member table itself.
export const joinDirectory: (db: Db, space: number, userId: string) => Promise<void> = async () => {};
export const leaveDirectory: (db: Db, space: number, userId: string) => Promise<void> = async () => {};

// The space's own tables, and the space that an invite of them leads to.
export const spaceTables = (db: Db): Db => db;
export const invitedSpace: (db: Db) => typeof spaceInvites.spaceId = () => spaceInvites.spaceId;

// Counts an invite of this person against their daily limit, across spaces. Returns when the oldest one that counts was made
// if they reached it; the invite's own row is what counts here.
export async function countInvite(tx: Db | Tx, { by, limit }: { by: string; tokenHash: string; space: number; limit: number }): Promise<Date | null> {
  // One at a time per person, so that invites made at the same moment in several spaces all count.
  await tx.select({ id: users.id }).from(users).where(eq(users.id, by)).for("no key update");
  const [oldest] = await tx
    .select({ madeAt: spaceInvites.madeAt })
    .from(spaceInvites)
    .where(and(eq(spaceInvites.invitedBy, by), gt(spaceInvites.madeAt, fromNow(-DAY))))
    .orderBy(desc(spaceInvites.madeAt))
    .offset(limit - 1)
    .limit(1);
  return oldest?.madeAt ?? null;
}

const DAY = 86_400_000;

export const forgetInviteTokens: (shared: Db | Tx, days: number) => Promise<void> = async () => {};
