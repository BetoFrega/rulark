// Moves the data of a Rulark from PostgreSQL to D1 and the SQLite database of each space, keeping every id, and tells whether
// both hold the same (docs/slices/cloudflare-migration.md). Rulark refuses writes while it runs. Text of a space goes as it is
// stored, encrypted or not. Delete with PostgreSQL.
import { asc, count, getTableColumns, sql } from "drizzle-orm";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import { getTableConfig as sqliteConfig, type SQLiteTable } from "drizzle-orm/sqlite-core";
import { inSpace } from "../core/spaces";
import type { Db, Tx } from "../db/client";
import * as shared from "../db/schema";
import * as sharedLite from "../db/shared-sqlite-schema";
import * as space from "../db/space-schema";
import * as spaceLite from "../db/space-sqlite-schema";

export type Pair = [from: PgTable, to: SQLiteTable];
type Target = BaseSQLiteDatabase<"sync" | "async", unknown, Record<string, unknown>>;

export interface Table {
  to: SQLiteTable;
  rows: Record<string, unknown>[];
  // The last id that PostgreSQL gave out, so that an id is never used again. Undefined for a table that numbers nothing.
  lastId?: number;
}

// In the order their rows can be written.
export const sharedTables: Pair[] = [
  [shared.users, sharedLite.users],
  [shared.sessions, sharedLite.sessions],
  [shared.accounts, sharedLite.accounts],
  [shared.verifications, sharedLite.verifications],
  [shared.jwks, sharedLite.jwks],
  [shared.oauthClients, sharedLite.oauthClients],
  [shared.oauthResources, sharedLite.oauthResources],
  [shared.oauthClientResources, sharedLite.oauthClientResources],
  [shared.oauthRefreshTokens, sharedLite.oauthRefreshTokens],
  [shared.oauthAccessTokens, sharedLite.oauthAccessTokens],
  [shared.oauthConsents, sharedLite.oauthConsents],
  [shared.oauthClientAssertions, sharedLite.oauthClientAssertions],
  [shared.spaces, sharedLite.spaces],
  [shared.spaceMembers, sharedLite.spaceMembers],
  [shared.spaceInvites, sharedLite.inviteTokens],
  [shared.agentSpaces, sharedLite.agentSpaces],
  [shared.spacePrefixes, sharedLite.spacePrefixes],
  [shared.spaceRepositories, sharedLite.spaceRepositories],
];

const ofSpace: Pair[] = [
  [space.products, spaceLite.products],
  [space.formerPrefixes, spaceLite.formerPrefixes],
  [space.productRepositories, spaceLite.productRepositories],
  [space.rules, spaceLite.rules],
  [space.ruleVersions, spaceLite.ruleVersions],
  [space.approvalWithdrawals, spaceLite.approvalWithdrawals],
  [space.versionQuestions, spaceLite.versionQuestions],
  [space.ruleMoves, spaceLite.ruleMoves],
  [space.deltaTakes, spaceLite.deltaTakes],
  [space.statusEvidence, spaceLite.statusEvidence],
];

// What PostgreSQL keeps for every space at once and SQLite inside each one.
const membersOfSpace: Pair[] = [
  [shared.spaceMembers, spaceLite.spaceMembers],
  [shared.productMembers, spaceLite.productMembers],
  [shared.productRoles, spaceLite.productRoles],
  [shared.spaceRoles, spaceLite.spaceRoles],
  [shared.spaceInvites, spaceLite.spaceInvites],
];

export async function readShared(db: Db, pairs: Pair[] = sharedTables): Promise<Table[]> {
  const tables: Table[] = [];
  for (const [from, to] of pairs) tables.push(await readTable(db, from, to, "public"));
  return tables;
}

export async function readSpace(db: Db, spaceId: number): Promise<Table[]> {
  const tables = await inSpace(db, spaceId, async (tx) => {
    const own: Table[] = [];
    for (const [from, to] of ofSpace) own.push(await readTable(tx, from, to, `space_${spaceId}`));
    return own;
  });
  for (const [from, to] of membersOfSpace) tables.push(await readTable(db, from, to, "public", spaceId));
  return tables;
}

async function readTable(db: Db | Tx, from: PgTable, to: SQLiteTable, schema: string, spaceId?: number): Promise<Table> {
  const all = db.select().from(from);
  const found = await (spaceId === undefined ? all : all.where(sql`space_id = ${spaceId}`));
  const columns = Object.entries(getTableColumns(to));
  const rows = found.map((row: Record<string, unknown>) =>
    Object.fromEntries(
      columns.map(([name, column]) => {
        if (!(name in row)) throw new Error(`${getTableConfig(from).name} has no ${name}`);
        const value = row[name];
        // Better Auth keeps lists and JSON as text in SQLite.
        const encoded = value !== null && typeof value === "object" && !(value instanceof Date) && column.dataType !== "json";
        return [name, encoded ? JSON.stringify(value) : value];
      }),
    ),
  );
  if (!columns.some(([, column]) => (column as { autoIncrement?: boolean }).autoIncrement)) return { to, rows };
  const sequence = sql`pg_get_serial_sequence(${`${schema}.${getTableConfig(from).name}`}, 'id')::regclass`;
  const { rows: last } = await db.execute<{ id: string | null }>(sql`select pg_sequence_last_value(${sequence}) as id`);
  return { to, rows, lastId: Number(last[0]!.id ?? 0) };
}

// D1 and a space's object take at most 100 values in one statement.
const VALUES_PER_STATEMENT = 100;

// Into tables that hold nothing: a second copy over a first one would mix the two.
export async function write(target: Target, tables: Table[]): Promise<void> {
  for (const { to } of tables) {
    const [found] = await target.select({ rows: count() }).from(to);
    if (found!.rows > 0) throw new Error(`Nothing was copied: ${sqliteConfig(to).name} already has rows`);
  }
  for (const { to, rows, lastId } of tables) {
    const size = Math.floor(VALUES_PER_STATEMENT / Object.keys(getTableColumns(to)).length);
    for (let i = 0; i < rows.length; i += size) await target.insert(to).values(rows.slice(i, i + size));
    if (lastId) {
      const { name } = sqliteConfig(to);
      await target.run(sql`delete from sqlite_sequence where name = ${name}`);
      await target.run(sql`insert into sqlite_sequence (name, seq) values (${name}, ${lastId})`);
    }
  }
}

// The names of the tables that do not hold exactly the rows read from PostgreSQL. Says nothing of what the rows are.
export async function differences(target: Target, tables: Table[]): Promise<string[]> {
  const different: string[] = [];
  for (const { to, rows } of tables) {
    const found = await target.select().from(to).orderBy(asc(sql`rowid`));
    const canonical = (all: Record<string, unknown>[]) => JSON.stringify(all.map((row) => JSON.stringify(Object.keys(getTableColumns(to)).map((name) => row[name]))).sort());
    if (canonical(found) !== canonical(rows)) different.push(`${sqliteConfig(to).name}: ${rows.length} rows in PostgreSQL, ${found.length} in SQLite`);
  }
  return different;
}
