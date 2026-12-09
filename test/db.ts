import pg from "pg";
import { sql } from "drizzle-orm";
import { createDb, type Db } from "../src/db/client";
import { clientConfig } from "#test-env";

export async function withTestDb(): Promise<{ db: Db; close: () => Promise<void> }> {
  const client = new pg.Client(clientConfig());
  await client.connect();
  const db = createDb(client);
  await db.execute(sql`truncate rule_versions, rules cascade`);
  return { db, close: () => client.end() };
}
