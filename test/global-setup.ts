import { migrateDatabase } from "../scripts/migrate-database";
import { databaseUrl } from "./env.node";

// The Workers database is the Hyperdrive localConnectionString in wrangler.hosted.jsonc, and the copy one is in vitest.config.ts.
const databases = [databaseUrl(), "postgres://postgres:postgres@127.0.0.1:5432/rulark_test_workers", "postgres://postgres:postgres@127.0.0.1:5432/rulark_test_copy"];

export default async function setup() {
  for (const connectionString of databases) await migrateDatabase(connectionString);
}
