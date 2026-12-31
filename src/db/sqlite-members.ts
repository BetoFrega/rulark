// The members of a space in its own SQLite database, and their names and the directory in D1. It runs inside the space's
// object, which runs one transaction at a time.
import { and, desc, eq, gt, inArray, lte, sql, type SQL } from "drizzle-orm";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import { atomically, type Db, type Tx } from "./client";
import { inviteTokens, spaceMembers as directory, users } from "./shared-sqlite-schema";
import { spaceInvites, spaceMembers } from "./space-sqlite-schema";

export { productMembers, productRoles, spaceInvites, spaceMembers, spaceRoles } from "./space-sqlite-schema";

export { spaceMembers as directory } from "./shared-sqlite-schema";

export const memberKey = () => [spaceMembers.userId];
export const ofSpace = (): SQL | undefined => undefined;
export const sameSpace = (): SQL | undefined => undefined;
export const spaceColumn = () => ({});

export const loginOf = sql<string>`coalesce(${users.githubLogin}, ${users.name})`;

// D1 binds at most 100 values in a statement.
const AT_ONCE = 90;

export async function peopleById(shared: Db | Tx, ids: string[]): Promise<{ userId: string; login: string }[]> {
  const found: { userId: string; login: string }[] = [];
  for (let i = 0; i < ids.length; i += AT_ONCE) {
    found.push(...(await (shared as Db).select({ userId: users.id as never, login: loginOf }).from(users as never).where(inArray(users.id, ids.slice(i, i + AT_ONCE)))));
  }
  return found.sort((a, b) => a.login.toLowerCase().localeCompare(b.login.toLowerCase()) || a.userId.localeCompare(b.userId));
}

// One value, however many products there are.
const listed = (products: number[]) => sql`select value from json_each(${JSON.stringify(products)})`;

export const invitesOnlyWithin = (products: number[]) => sql`not exists (select 1 from json_each(${spaceInvites.productIds}) where value not in (${listed(products)}))`;
export const invitesWith = (product: number) => sql`exists (select 1 from json_each(${spaceInvites.productIds}) where value = ${product})`;

export interface Change {
  tx: Tx;
  shared: Db | Tx;
  after: (step: () => Promise<void>) => void;
}

const objects = new WeakMap<object, { own: Db; space: number }>();

// The object says which space it is and which database is its own, for the connection to D1 that it hands to the core.
export function holdSpace(shared: object, own: Db, space: number): void {
  if ((objects.get(shared)?.space ?? space) !== space) throw new Error("This connection holds another space.");
  objects.set(shared, { own, space });
}

export const spaceTables = (db: Db): Db => objects.get(db)!.own;
export const invitedSpace = (db: Db) => sql<number>`${objects.get(db)!.space}`.mapWith(Number);

// space: the one the caller names, when it names one, which has to be the one this object holds.
export async function changing<T>(db: Db, space: number | undefined, work: (change: Change) => Promise<T>): Promise<T> {
  if (space !== undefined && space !== objects.get(db)!.space) throw new Error(`Space ${space} is not the one that this object holds.`);
  const steps: (() => Promise<void>)[] = [];
  const result = await atomically(spaceTables(db), (tx) => work({ tx, shared: db, after: (step) => steps.push(step) }));
  for (const step of steps) await step();
  return result;
}

// The directory may list more people than the space has, never fewer: the space is what says who is in it.
export async function joinDirectory(db: Db, space: number, userId: string): Promise<void> {
  await (db as Db).insert(directory as never).values({ spaceId: space, userId } as never).onConflictDoNothing();
}

export async function leaveDirectory(db: Db, space: number, userId: string): Promise<void> {
  // In the object's turn, so that whoever joined again meanwhile stays listed.
  await atomically(spaceTables(db), async (tx) => {
    const [back] = await (tx as unknown as BaseSQLiteDatabase<"async", unknown>).select({ userId: spaceMembers.userId }).from(spaceMembers).where(eq(spaceMembers.userId, userId));
    if (!back) await (db as Db).delete(directory as never).where(and(eq(directory.spaceId, space), eq(directory.userId, userId)));
  });
}

const DAY = 86_400_000;

// D1 has no interactive transaction, so one statement counts and writes. An invite that then fails to be stored still counts.
export async function countInvite(shared: Db | Tx, { by, limit, tokenHash, space }: { by: string; tokenHash: string; space: number; limit: number }): Promise<Date | null> {
  const d1 = shared as unknown as BaseSQLiteDatabase<"async", unknown>;
  const since = Date.now() - DAY;
  const written = await d1.all(sql`insert into ${inviteTokens} (token_hash, space_id, invited_by, made_at)
    select ${tokenHash}, ${space}, ${by}, ${Date.now()}
    where (select count(*) from ${inviteTokens} where ${inviteTokens.invitedBy} = ${by} and ${inviteTokens.madeAt} > ${since}) < ${limit}
    returning token_hash`);
  if (written.length > 0) return null;
  const [oldest] = await d1
    .select({ madeAt: inviteTokens.madeAt })
    .from(inviteTokens)
    .where(and(eq(inviteTokens.invitedBy, by), gt(inviteTokens.madeAt, new Date(since))))
    .orderBy(desc(inviteTokens.madeAt))
    .offset(limit - 1)
    .limit(1);
  return oldest!.madeAt;
}

export async function forgetInviteTokens(shared: Db | Tx, days: number): Promise<void> {
  await (shared as unknown as BaseSQLiteDatabase<"async", unknown>).delete(inviteTokens).where(lte(inviteTokens.madeAt, new Date(Date.now() - days * DAY)));
}
