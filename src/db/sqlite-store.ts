// What the core's queries need that SQLite says otherwise than PostgreSQL (postgres-store.ts). It runs inside a space's object.
import { type AnyColumn, and, eq, isNull, ne, or, type SQL, sql } from "drizzle-orm";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { heldBy } from "./held-space";
import type { SavedRepository } from "./postgres-store";
import { spacePrefixes, spaceRepositories } from "./shared-sqlite-schema";

// A space's object runs one transaction at a time, so there is nothing to lock.
export const lockRows = <T>(query: T): T => query;

export async function takeProductsTurn(): Promise<void> {}

export async function takeKeyTurn(): Promise<void> {}

// The clock of the Worker. It differs between statements, so whoever writes one instant twice asks once.
export const now = (): Date => new Date();

export const fromNow = (milliseconds: number): Date => new Date(Date.now() + milliseconds);

// D1 has no interactive transaction: a batch is one.
export async function together(db: unknown, writes: (q: unknown) => unknown[]): Promise<void> {
  await (db as { batch: (queries: unknown[]) => Promise<unknown> }).batch(writes(db));
}

// A statement binds at most 100 values, and a list is one here, however long.
export const among = (column: AnyColumn, values: readonly (number | string)[]): SQL => sql`${column} in (select value from json_each(${JSON.stringify(values)}))`;

// For the same limit: no row of these has more than 6.
export const inChunks = <T>(rows: T[]): T[][] => Array.from({ length: Math.ceil(rows.length / 16) }, (_, i) => rows.slice(i * 16, i * 16 + 16));

type D1 = BaseSQLiteDatabase<"async", unknown>;

// Saves first and claims after, so a claim that is refused undoes what was saved. A claim whose transaction then fails stays with
// this space, which can use it later.
export async function savePrefix(tx: object, prefix: string, save: () => PromiseLike<unknown>): Promise<boolean> {
  const { shared, space, refuseChanges } = heldBy(tx);
  await save();
  refuseChanges();
  const d1 = shared as unknown as D1;
  await d1.insert(spacePrefixes).values({ prefix, spaceId: space }).onConflictDoNothing();
  const [own] = await d1.select({ prefix: spacePrefixes.prefix }).from(spacePrefixes).where(and(eq(spacePrefixes.prefix, prefix), eq(spacePrefixes.spaceId, space)));
  return own !== undefined;
}

export async function saveRepository<T extends SavedRepository>(tx: object, save: () => PromiseLike<T[]>): Promise<T[] | undefined> {
  const saved = await save();
  heldBy(tx).refuseChanges();
  for (const repository of saved) if (!(await claimRepository(tx, repository))) return undefined;
  return saved;
}

// A repository that a space has proven, with GitHub's id, stands in the way of the others: by its name for a space that types it,
// by the id for a run of the CI.
async function claimRepository(tx: object, { productId, name: typed, githubId }: SavedRepository): Promise<boolean> {
  const { shared, space, after, dropRepository } = heldBy(tx);
  const d1 = shared as unknown as DrizzleD1Database;
  const name = typed.toLowerCase();
  const r = spaceRepositories;
  const own = and(eq(r.spaceId, space), eq(r.productId, productId));
  const typedElsewhere = and(ne(r.spaceId, space), eq(r.name, name), isNull(r.githubId));
  const stands = await d1.select({ space: r.spaceId, product: r.productId, name: r.name, githubId: r.githubId }).from(r).where(or(own, typedElsewhere));
  const others = stands.filter((row) => row.space !== space);
  // The row of the other space goes last, so a run that stops halfway leaves it for the next one to find.
  const dropOthers = () => {
    for (const other of others)
      after(async () => {
        await dropRepository(other.space, other.product, name);
        await d1.delete(r).where(and(typedElsewhere, eq(r.spaceId, other.space), eq(r.productId, other.product)));
      });
  };
  // Every run of a CI saves its connection again, mostly with nothing new.
  if (stands.some((row) => row.space === space && row.name === name && row.githubId === githubId)) {
    if (githubId !== null) dropOthers();
    return true;
  }
  const proven = sql`select 1 from ${r} where ${r.spaceId} <> ${space} and ${r.githubId} is not null and ${githubId === null ? eq(r.name, name) : eq(r.githubId, githubId)}`;
  // Another product of the space that proved the name keeps the proof, so it holds when the first product disconnects.
  const proof = githubId === null ? sql`(select ${r.githubId} from ${r} where ${r.spaceId} = ${space} and ${r.name} = ${name} and ${r.githubId} is not null limit 1)` : sql`${githubId}`;
  const claim = d1
    .insert(r)
    .select(sql`select ${space}, ${productId}, ${name}, ${proof} where not exists (${proven})`)
    .onConflictDoUpdate({ target: [r.spaceId, r.productId], set: { name: sql`excluded.name`, githubId: sql`excluded.github_id` } })
    .returning({ product: r.productId });
  const claimed = sql`exists (select 1 from ${r} where ${own} and ${r.name} = ${name} and ${r.githubId} is ${githubId})`;
  if (githubId === null) return (await claim).length > 0;
  // One transaction, so two spaces that claim the same repository take turns.
  const [kept] = await d1.batch([
    claim,
    d1.update(r).set({ githubId }).where(and(eq(r.spaceId, space), eq(r.name, name), isNull(r.githubId), claimed)),
  ]);
  if (kept.length === 0) return false;
  dropOthers();
  return true;
}

export async function forgetRepository(tx: object, product: number): Promise<void> {
  const { shared, space, refuseChanges } = heldBy(tx);
  refuseChanges();
  await (shared as unknown as D1).delete(spaceRepositories).where(and(eq(spaceRepositories.spaceId, space), eq(spaceRepositories.productId, product)));
}
