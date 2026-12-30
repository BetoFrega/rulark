import { getTableConfig as postgres, PgTable } from "drizzle-orm/pg-core";
import { getTableConfig as sqlite, SQLiteTable } from "drizzle-orm/sqlite-core";
import { is } from "drizzle-orm";
import { expect, test } from "vitest";
import * as pg from "../src/db/space-schema";
import * as lite from "../src/db/space-sqlite-schema";

interface Config {
  name: string;
  columns: { name: string; notNull: boolean; hasDefault: boolean; primary: boolean; isUnique: boolean }[];
  indexes: { config: { name?: string } }[];
  checks: { name: string }[];
  foreignKeys: unknown[];
}

// What both databases must say alike. A serial has a default in PostgreSQL, and an id of SQLite has none.
const shape = (table: Config) => ({
  name: table.name,
  columns: table.columns.map((c) => [c.name, c.notNull, c.primary ? "id" : c.hasDefault, c.isUnique]).sort(),
  indexes: table.indexes.map((i) => i.config.name).sort(),
  checks: table.checks.map((c) => c.name).sort(),
  foreignKeys: table.foreignKeys.length,
});

test("the SQLite database of a space has the tables of the PostgreSQL one", () => {
  const tables = <T>(module: object, type: new (...args: never[]) => T) => Object.values(module).filter((value) => is(value, type as never)) as T[];
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  expect(tables(lite, SQLiteTable).map((t) => shape(sqlite(t) as unknown as Config)).sort(byName)).toEqual(tables(pg, PgTable).map((t) => shape(postgres(t) as unknown as Config)).sort(byName));
});
