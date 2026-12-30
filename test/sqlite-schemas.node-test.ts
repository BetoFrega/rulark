import { getTableConfig as postgres, PgTable } from "drizzle-orm/pg-core";
import { getTableConfig as sqlite, SQLiteTable } from "drizzle-orm/sqlite-core";
import { is } from "drizzle-orm";
import { expect, test } from "vitest";
import * as pgCloud from "../src/cloud/schema";
import * as liteCloud from "../src/cloud/sqlite-schema";
import * as pgShared from "../src/db/schema";
import * as liteShared from "../src/db/shared-sqlite-schema";
import * as pgSpace from "../src/db/space-schema";
import * as liteSpace from "../src/db/space-sqlite-schema";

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

const tables = <T>(module: object, type: new (...args: never[]) => T) => Object.values(module).filter((value) => is(value, type as never)) as T[];
const postgresOf = (...modules: object[]) => new Map(modules.flatMap((m) => tables(m, PgTable)).map((t) => shape(postgres(t) as unknown as Config)).map((s) => [s.name, s]));
const sqliteOf = (...modules: object[]) => new Map(modules.flatMap((m) => tables(m, SQLiteTable)).map((t) => shape(sqlite(t) as unknown as Config)).map((s) => [s.name, s]));

type Shape = ReturnType<typeof shape>;
const without = (table: Shape, columns: string[], foreignKeys = table.foreignKeys): Shape => ({ ...table, columns: table.columns.filter(([name]) => !columns.includes(name as string)), foreignKeys });

// What PostgreSQL keeps for every space and SQLite keeps inside one, where no column names the space and the people are in D1.
const inSpace = (shared: Map<string, Shape>) =>
  [
    without(shared.get("space_members")!, ["space_id"], 0),
    without(shared.get("product_members")!, ["space_id"]),
    without(shared.get("product_roles")!, ["space_id"]),
    without(shared.get("space_roles")!, ["space_id"]),
    without(shared.get("space_invites")!, ["space_id"], 0),
  ].map((table) => [table.name, table] as const);

test("the SQLite database of a space has the tables of the PostgreSQL one, and its members", () => {
  expect(sqliteOf(liteSpace)).toEqual(new Map([...postgresOf(pgSpace), ...inSpace(postgresOf(pgShared))]));
});

test("D1 has the shared tables of PostgreSQL", () => {
  const expected = postgresOf(pgShared, pgCloud);
  // The object migrates itself, so D1 neither keeps the migrations of a space nor counts them.
  expected.delete("space_migrations");
  expected.set("spaces", without(expected.get("spaces")!, ["migrations"]));
  // The roles of a member and the invites live with the space.
  for (const name of ["product_members", "product_roles", "space_roles", "space_invites"]) expected.delete(name);
  expected.set("space_members", without(expected.get("space_members")!, ["whole"]));
  const actual = sqliteOf(liteShared, liteCloud);
  actual.delete("invite_tokens");
  expect(actual).toEqual(expected);
});
