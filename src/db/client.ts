import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Client, Pool } from "pg";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;

export function createDb(client: Pool | Client): Db {
  return drizzle(client, { schema });
}

export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// The only way to a transaction: a SQLite Durable Object holds one through its storage, not through Drizzle
// (test/durable-object/transactions.do-test.ts).
export function atomically<T>(db: Db | Tx, work: (tx: Tx) => Promise<T>): Promise<T> {
  // eslint-disable-next-line no-restricted-syntax
  return db.transaction(work);
}
