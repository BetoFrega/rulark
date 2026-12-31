// What the core's queries need from PostgreSQL that SQLite says otherwise. The build of the space object takes sqlite-store.ts.
import { sql } from "drizzle-orm";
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

// Rows in as few inserts as the database takes.
export const inChunks = <T>(rows: T[]): T[][] => (rows.length > 0 ? [rows] : []);
