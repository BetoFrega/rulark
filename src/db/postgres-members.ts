// Who is in a space, their roles and its invites. PostgreSQL keeps them for every space in shared tables with a column for
// the space; in SQLite they are in the space's own database, which sqlite-members.ts says.
import { arrayContained, arrayContains, asc, eq, inArray, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import { atomically, type Db, type Tx } from "./client";
import { spaceInvites, users } from "./schema";

export { productMembers, productRoles, spaceInvites, spaceMembers, spaceRoles } from "./schema";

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
export function changing<T>(db: Db, _space: number, work: (change: Change) => Promise<T>): Promise<T> {
  return atomically(db, async (tx) => {
    const steps: (() => Promise<void>)[] = [];
    const result = await work({ tx, shared: tx, after: (step) => steps.push(step) });
    for (const step of steps) await step();
    return result;
  });
}

// The directory that leads from a person to their spaces is the member table itself.
export const leaveDirectory: (db: Db, space: number, userId: string) => Promise<void> = async () => {};

