// Moves the data of a Rulark from PostgreSQL to D1 and the SQLite database of each space, keeping every id, and tells whether
// both hold the same (docs/slices/cloudflare-migration.md). Rulark refuses writes while it runs. Text of a space goes as it is
// stored, encrypted or not. Delete with PostgreSQL.
import { count, eq, getTableColumns, getTableName, sql } from "drizzle-orm";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import { getTableConfig as sqliteConfig, integer, type SQLiteTable, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { atomically, type Db, type Tx } from "../db/client";
import * as shared from "../db/schema";
import * as sharedLite from "../db/shared-sqlite-schema";
import * as space from "../db/space-schema";
import * as spaceLite from "../db/space-sqlite-schema";
import { withoutParameters } from "../log";

export type Pair = [from: PgTable, to: SQLiteTable];
export type Target = BaseSQLiteDatabase<"sync" | "async", unknown, Record<string, unknown>>;

export interface Table {
  to: SQLiteTable;
  // Lists and JSON that SQLite keeps as text.
  encoded: string[];
  rows: Record<string, unknown>[];
  // The last id that PostgreSQL gave out, so that an id is never used again. Undefined for a table that numbers nothing.
  lastId?: number;
  // How many rows PostgreSQL counts, asked apart from the read, so that a read that misses rows does not pass the check.
  counted: number;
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
  [shared.spaceDeletionLinks, sharedLite.spaceDeletionLinks],
  [shared.agentSpaces, sharedLite.agentSpaces],
  [shared.spacePrefixes, sharedLite.spacePrefixes],
  [shared.spaceRepositories, sharedLite.spaceRepositories],
];

export const ofSpace: Pair[] = [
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
export const membersOfSpace: Pair[] = [
  [shared.spaceMembers, spaceLite.spaceMembers],
  [shared.productMembers, spaceLite.productMembers],
  [shared.productRoles, spaceLite.productRoles],
  [shared.spaceRoles, spaceLite.spaceRoles],
  [shared.spaceInvites, spaceLite.spaceInvites],
];

// One table of PostgreSQL to read. own: it is in the schema of the space, which only the role of that space reads.
export interface Source {
  pair: Pair;
  space?: number;
  own?: boolean;
}

export const sourcesOf = (space: number): Source[] => [...ofSpace.map((pair) => ({ pair, space, own: true })), ...membersOfSpace.map((pair) => ({ pair, space }))];

const isNumbered = ([, to]: Pair) => Object.values(getTableColumns(to)).some((column) => (column as { autoIncrement?: boolean }).autoIncrement);

// Better Auth keeps lists and JSON as text in SQLite.
export const encodedColumns = ([from, to]: Pair): string[] => {
  const columns = getTableColumns(from);
  return Object.entries(getTableColumns(to)).flatMap(([name, { dataType }]) => (["json", "array"].includes(columns[name]?.dataType ?? "") && dataType !== "json" ? [name] : []));
};

export async function readTables(db: Db, sources: Source[]): Promise<Table[]> {
  const tables: Table[] = [];
  for (const source of sources) tables.push(await readTable(db, source));
  return tables;
}

async function readTable(db: Db, { pair, space, own }: Source): Promise<Table> {
  const [from, to] = pair;
  const schema = own ? `space_${space}` : "public";
  const ofOne = space === undefined || own ? undefined : sql`space_id = ${space}`;
  const { name } = getTableConfig(from);
  // Before the rows, and as the owner: the role of the space would also miss here a row that it misses there.
  const { rows: total } = await db.execute<{ rows: string }>(sql`select count(*) as rows from ${sql.identifier(schema)}.${sql.identifier(name)} where ${ofOne ?? sql`true`}`);
  const counted = Number(total[0]!.rows);
  const lastId = isNumbered(pair) ? await lastIdOf(db, `${schema}.${name}`) : undefined;
  // A derived Rule refers to one with a lower id, which must be inserted before it.
  const { id } = getTableColumns(from);
  const select = (q: Db | Tx): Promise<Record<string, unknown>[]> => {
    const all = q.select().from(from).where(ofOne);
    return (id ? all.orderBy(id) : all) as never;
  };
  const found = own
    ? await atomically(db, async (tx) => {
        // As in src/core/spaces.ts, whose queries are the ones of SQLite in the Worker that copies.
        await tx.execute(sql`select set_config('role', 'rulark_space', true), set_config('search_path', ${schema}, true), set_config('rulark.space', ${schema}, true)`);
        return select(tx);
      })
    : await select(db);
  const columns = columnsOf(to);
  const encoded = encodedColumns(pair);
  const rows = found.map((row) =>
    Object.fromEntries(
      columns.map((name) => {
        if (!(name in row)) throw new Error(`${getTableName(from)} has no ${name}`);
        const value = row[name];
        return [name, value !== null && encoded.includes(name) ? JSON.stringify(value) : value];
      }),
    ),
  );
  return { to, encoded, rows, counted, lastId };
}

async function lastIdOf(db: Db, table: string): Promise<number> {
  const { rows } = await db.execute<{ id: string | null }>(sql`select pg_sequence_last_value(pg_get_serial_sequence(${table}, 'id')::regclass) as id`);
  return Number(rows[0]!.id ?? 0);
}

// Where SQLite keeps the last id of each table that numbers its rows.
export const sequences = sqliteTable("sqlite_sequence", { name: text().notNull(), seq: integer().notNull() });

// D1 and a space's object take at most 100 values in one statement.
const VALUES_PER_STATEMENT = 100;

// Writes into tables that hold nothing, and says whether it did: a second copy over a first one would mix the two. together runs all the
// statements or none, so a copy that stops halfway leaves the tables empty.
export async function write(target: Target, tables: Table[], together: (statements: () => PromiseLike<unknown>[]) => Promise<unknown>): Promise<boolean> {
  for (const { to } of tables) {
    const [found] = await target.select({ rows: count() }).from(to);
    if (found!.rows > 0) return false;
  }
  if (tables.every(({ rows, lastId }) => rows.length === 0 && !lastId)) return true;
  await together(() => statementsFor(target, tables)).catch((error: unknown) => {
    // The values of a statement can be tokens and addresses of people.
    throw withoutParameters(error);
  });
  return true;
}

function statementsFor(target: Target, tables: Table[]): PromiseLike<unknown>[] {
  const statements: PromiseLike<unknown>[] = [];
  for (const { to, rows, lastId } of tables) {
    const size = Math.floor(VALUES_PER_STATEMENT / Object.keys(getTableColumns(to)).length);
    for (let i = 0; i < rows.length; i += size) statements.push(target.insert(to).values(rows.slice(i, i + size)));
    if (lastId) {
      const { name } = sqliteConfig(to);
      statements.push(target.delete(sequences).where(eq(sequences.name, name)), target.insert(sequences).values({ name, seq: lastId }));
    }
  }
  return statements;
}

// encoded: columns of JSON kept as text. PostgreSQL stores the keys of an object in its own order.
const canonical = (columns: string[], rows: Record<string, unknown>[], encoded: string[] = [], back = false) => {
  const value = (row: Record<string, unknown>, column: string): unknown => (encoded.includes(column) && row[column] !== null ? JSON.parse(row[column] as string) : row[column]);
  return JSON.stringify(rows.map((row) => JSON.stringify(columns.map((column) => (back ? storable(value(row, column)) : value(row, column))), inKeyOrder)).sort());
};
const inKeyOrder = (_key: string, value: unknown) => (value !== null && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value);
// PostgreSQL refuses two things that SQLite keeps in a text: the character U+0000 and half of a pair of UTF-16. Both become U+FFFD.
export const storable = (value: unknown): unknown => {
  if (typeof value === "string") return value.replaceAll("\0", "\uFFFD").toWellFormed();
  if (value === null || typeof value !== "object" || value instanceof Date) return value;
  return Array.isArray(value) ? value.map(storable) : Object.fromEntries(Object.entries(value).map(([key, of]) => [storable(key), storable(of)]));
};
const columnsOf = (to: SQLiteTable) => Object.keys(getTableColumns(to));

// What does not hold exactly what PostgreSQL does, one line for each table. Says nothing of what the rows are.
// back: PostgreSQL got what it holds from the way back.
export async function differences(target: Target, tables: Table[], back = false): Promise<string[]> {
  const different: string[] = [];
  for (const { to, encoded, rows, counted, lastId } of tables) {
    // PostgreSQL numbers the invites of every space together, and each object its own, so the way back gives them other ids. Nothing
    // refers to one.
    const renumbered = back && to === spaceLite.spaceInvites;
    const columns = columnsOf(to).filter((column) => !(renumbered && column === "id"));
    const { name } = sqliteConfig(to);
    const found = await target.select().from(to);
    if (found.length !== counted || canonical(columns, found, encoded, back) !== canonical(columns, rows, encoded, back)) different.push(`${name}: ${counted} rows in PostgreSQL, ${found.length} in SQLite`);
    if (!lastId || renumbered) continue;
    const [last] = await target.values<[number]>(sql`select seq from sqlite_sequence where name = ${name}`);
    if (last?.[0] !== lastId) different.push(`${name}: the next id would not follow the ${lastId} of PostgreSQL`);
  }
  return different;
}

export interface Checked {
  rows: number;
  // One line for each table that does not hold what PostgreSQL does.
  different: string[];
}

// Reads PostgreSQL again and compares one table at a time, because a Worker has 128 MB.
export async function check(db: Db, target: Target, sources: Source[], back = false): Promise<Checked> {
  const checked: Checked = { rows: 0, different: [] };
  for (const source of sources) {
    const table = await readTable(db, source);
    checked.rows += table.rows.length;
    checked.different.push(...(await differences(target, [table], back)));
  }
  return checked;
}

// What was written into each table, in one short text that any change of a row makes another, an update or a deletion included.
export async function digestsOf(tables: Table[]): Promise<string[]> {
  const digests: string[] = [];
  for (const { to, rows } of tables) digests.push(await digestOf(to, rows));
  return digests;
}

async function digestOf(to: SQLiteTable, rows: Record<string, unknown>[]): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical(columnsOf(to), rows)));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// Throws when a table does not hold exactly what was copied into it: somebody already uses it, and it may not be erased. Without digests
// nothing was copied, and only empty tables pass.
export async function refuseUsed(target: Target, sources: Source[], copied: string[] | undefined): Promise<void> {
  for (const [i, { pair: [, to] }] of sources.entries()) {
    const rows = await target.select().from(to);
    if (copied ? (await digestOf(to, rows)) !== copied[i] : rows.length > 0) throw new Error("Nothing was erased: somebody changed the copy.");
  }
}
