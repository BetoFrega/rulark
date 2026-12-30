import type { DurableObjectStorage } from "@cloudflare/workers-types";
import { drizzle } from "drizzle-orm/durable-sqlite";
import { migrate } from "drizzle-orm/durable-sqlite/migrator";
import migrations from "../../drizzle/sqlite-space/migrations.js";
import * as schema from "./space-sqlite-schema";

// The database of a space in the storage of its Durable Object, with every migration it lacked applied. The object calls it before it
// answers anything.
export async function openSpaceDatabase(storage: DurableObjectStorage) {
  const db = drizzle(storage, { schema });
  await migrate(db, migrations);
  return db;
}
