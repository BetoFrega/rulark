import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import type { Client, Pool } from "pg";
import * as schema from "./schema";

export type Db = NodePgDatabase<typeof schema>;

export function createDb(client: Pool | Client): Db {
  return drizzle(client, { schema });
}
