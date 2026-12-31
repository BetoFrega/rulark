// The members of a space in its own SQLite database, and their names and the directory in D1. It runs inside the space's
// object, which runs one transaction at a time.
import { and, eq, inArray, sql, type SQL } from "drizzle-orm";
import { atomically, type Db, type Tx } from "./client";
import { spaceMembers as directory, users } from "./shared-sqlite-schema";
import { spaceInvites } from "./space-sqlite-schema";

export { productMembers, productRoles, spaceInvites, spaceMembers, spaceRoles } from "./space-sqlite-schema";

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

const listed = (products: number[]) => sql.join(products.map((id) => sql`${id}`), sql`, `);

export const invitesOnlyWithin = (products: number[]) => sql`not exists (select 1 from json_each(${spaceInvites.productIds}) where value not in (${listed(products)}))`;
export const invitesWith = (product: number) => sql`exists (select 1 from json_each(${spaceInvites.productIds}) where value = ${product})`;

export interface Change {
  tx: Tx;
  shared: Db | Tx;
  after: (step: () => Promise<void>) => void;
}

const objects = new WeakMap<object, Db>();

// The object says which database is its space's, for the connection to D1 that it hands to the core.
export function holdSpace(shared: object, own: Db): void {
  objects.set(shared, own);
}

export async function changing<T>(db: Db, _space: number, work: (change: Change) => Promise<T>): Promise<T> {
  const steps: (() => Promise<void>)[] = [];
  const result = await atomically(objects.get(db)!, (tx) => work({ tx, shared: db, after: (step) => steps.push(step) }));
  for (const step of steps) await step();
  return result;
}

export async function leaveDirectory(db: Db, space: number, userId: string): Promise<void> {
  await (db as Db).delete(directory as never).where(and(eq(directory.spaceId, space), eq(directory.userId, userId)));
}
