import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { databaseUrl } from "./env.node";

// The Workers database is the Hyperdrive localConnectionString in wrangler.jsonc.
const databases = [databaseUrl(), "postgres://postgres:postgres@127.0.0.1:5432/rulark_test_workers"];

export default async function setup() {
  for (const connectionString of databases) {
    const pool = new pg.Pool({ connectionString });
    await migrate(drizzle(pool), { migrationsFolder: "drizzle" });
    await pool.end();
  }
}
