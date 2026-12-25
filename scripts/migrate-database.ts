import { sql } from "drizzle-orm";
import { readMigrationFiles } from "drizzle-orm/migrator";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { spaceMigrations, spaces } from "../src/db/schema";

// Migrates the shared schema, then every space. A space that fails undoes the migration of all of them, and stops the deploy.
export async function migrateDatabase(connectionString: string, spaceMigrationsFolder = "drizzle/space"): Promise<void> {
  const pool = new pg.Pool({ connectionString });
  try {
    const db = drizzle(pool);
    await migrate(db, { migrationsFolder: "drizzle" });
    // drizzle-kit writes the schema public in every reference. Without it, a statement works in the space that runs it.
    const files = readMigrationFiles({ migrationsFolder: spaceMigrationsFolder }).map((file, number) => ({
      number,
      statements: file.sql.map((statement) => statement.replaceAll('REFERENCES "public".', "REFERENCES ")),
    }));
    await db.transaction(async (tx) => {
      for (const file of files) await tx.insert(spaceMigrations).values(file).onConflictDoUpdate({ target: spaceMigrations.number, set: { statements: file.statements } });
      await tx.select({ migrated: sql`rulark_migrate_space(${spaces.id})::text` }).from(spaces).orderBy(spaces.id);
    });
  } finally {
    await pool.end();
  }
}
