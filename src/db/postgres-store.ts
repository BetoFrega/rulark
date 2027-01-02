// What the core's queries need from PostgreSQL that SQLite says otherwise. The build of the space object takes sqlite-store.ts.
import { type AnyColumn, DrizzleQueryError, inArray, type SQL, sql } from "drizzle-orm";
import type { LockConfig, LockStrength } from "drizzle-orm/pg-core";
import { atomically, type Db, type Tx } from "./client";

// The database's clock, which its functions compare with too. It stays the same until the transaction ends.
export const now = () => sql<Date>`now()`;

export const fromNow = (milliseconds: number) => sql<Date>`now() + make_interval(secs => ${milliseconds / 1000})`;

// Holds the rows that the query returns until the transaction ends.
export const lockRows = <R>(query: { for: (strength: LockStrength, config?: LockConfig) => R }, strength: LockStrength, config?: LockConfig): R => query.for(strength, config);

// Registering and changing products run one at a time in a space. The first space keeps the key of the server from before
// spaces, so that no two versions running during a deploy have different ones.
export async function takeProductsTurn(tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(case current_schema() when 'space_1' then 'products' else 'products of ' || current_schema() end))`);
}

// Creations with the same idempotency key run one at a time.
export async function takeKeyTurn(tx: Tx, key: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"key:" + key}))`);
}

// Writes to the shared tables that happen all or none.
export function together(db: Db, writes: (q: Tx) => PromiseLike<unknown>[]): Promise<void> {
  return atomically(db, async (tx) => {
    for (const write of writes(tx)) await write;
  });
}

// Saves a prefix that a product takes, which no other space may have or have had. Says whether it did: a trigger refuses it.
export const savePrefix = (_tx: Db | Tx, _prefix: string, save: () => PromiseLike<unknown>): Promise<boolean> => unlessRefused("space_prefixes_pkey", async () => (await save(), true)).then((saved) => saved ?? false);

export interface SavedRepository {
  productId: number;
  name: string;
  githubId: number | null;
}

// Saves the repositories of products. Undefined when another space has proven one of them, by its name or by GitHub's id: a
// trigger refuses it, and removes what other spaces only typed.
export const saveRepository = <T extends SavedRepository>(_tx: Db | Tx, save: () => PromiseLike<T[]>): Promise<T[] | undefined> => unlessRefused("space_repositories_one_space", save);

export const forgetRepository: (tx: Db | Tx, product: number) => Promise<void> = async () => {};

async function unlessRefused<T>(constraint: string, save: () => PromiseLike<T>): Promise<T | undefined> {
  try {
    return await save();
  } catch (error) {
    const cause = error instanceof DrizzleQueryError ? (error.cause as { constraint?: string } | undefined) : undefined;
    if (cause?.constraint === constraint) return undefined;
    throw error;
  }
}

// The rows whose column has one of the values.
export const among = (column: AnyColumn, values: readonly (number | string)[]): SQL => inArray(column, [...values]);

// Rows in as few inserts as the database takes.
export const inChunks = <T>(rows: T[]): T[][] => (rows.length > 0 ? [rows] : []);
