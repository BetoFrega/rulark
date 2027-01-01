// The way back: writes what D1 and the objects hold into a new PostgreSQL database that scripts/migrate-database.ts just made, keeping every
// id but those of invites (docs/slices/cloudflare-migration.md). check of copy.ts then compares both. Delete with PostgreSQL.
import { eq, sql } from "drizzle-orm";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import { atomically, type Db, type Tx } from "../db/client";
import * as shared from "../db/schema";
import { describeError } from "../log";
import { encodedColumns, membersOfSpace, ofSpace, type Pair, sequences, type Source, storable, type Target } from "./copy";

// The rows of one table of SQLite, and the last id it gave out.
export interface Kept {
  rows: Record<string, unknown>[];
  lastId?: number;
}

export async function keptIn(target: Target, sources: Source[]): Promise<Kept[]> {
  const kept: Kept[] = [];
  for (const { pair } of sources) {
    const rows = await target.select().from(pair[1]);
    const [last] = await target.select().from(sequences).where(eq(sequences.name, getTableConfig(pair[0]).name));
    kept.push({ rows, lastId: last?.seq });
  }
  return kept;
}

// What these hold in PostgreSQL comes from the objects: D1 keeps only where to find them.
// D1 drops some of those rows later than the objects, so the check leaves them out too.
const ofObjects = new Set<PgTable>(membersOfSpace.map(([from]) => from));
export const keptByD1 = (pairs: Pair[]) => pairs.filter(([from]) => !ofObjects.has(from));

// All or nothing. kept: what D1 holds, in the order of pairs. keptOf: what the object of a space holds, in the order of sourcesOf.
export async function writeBack(db: Db, pairs: Pair[], kept: Kept[], keptOf: (space: number) => Promise<Kept[]>): Promise<void> {
  await atomically(db, async (tx) => {
    // Production has both, so nothing here can touch it.
    for (const table of [shared.users, shared.spacePrefixes]) if ((await tx.select({ found: sql`1` }).from(table).limit(1)).length > 0) throw new Error("Nothing was written: this PostgreSQL database is in use. Make a new one and migrate it.");
    // The space that the migrations make.
    for (const { id } of await tx.select({ id: shared.spaces.id }).from(shared.spaces)) await tx.execute(sql`drop schema ${sql.identifier(`space_${id}`)} cascade`);
    await tx.delete(shared.spaces);

    for (const [i, pair] of pairs.entries()) await insert(tx, pair, "public", kept[i]!.rows, kept[i]!.lastId);
    for (const { id } of await tx.select({ id: shared.spaces.id }).from(shared.spaces).orderBy(shared.spaces.id)) {
      const schema = `space_${id}`;
      await tx.execute(sql`create schema ${sql.identifier(schema)}`);
      await tx.execute(sql`select rulark_migrate_space(${id})`);
      const own = await keptOf(id);
      await tx.execute(sql`select set_config('search_path', ${`${schema}, public`}, true)`);
      // D1 already says which prefixes and repositories are of each space, and these triggers would say it again or refuse.
      await tx.execute(sql`alter table products disable trigger user`);
      await tx.execute(sql`alter table product_repositories disable trigger user`);
      for (const [i, pair] of ofSpace.entries()) await insert(tx, pair, schema, own[i]!.rows, own[i]!.lastId);
      await tx.execute(sql`alter table products enable trigger user`);
      await tx.execute(sql`alter table product_repositories enable trigger user`);
      // Without the id of an invite: two spaces may have the same one.
      for (const [i, pair] of membersOfSpace.entries()) await insert(tx, pair, "public", own[ofSpace.length + i]!.rows.map((row) => ({ ...row, id: undefined, spaceId: id })));
      await tx.execute(sql`select set_config('search_path', 'public', true)`);
    }
  });
}

// PostgreSQL takes 65,535 values in one statement.
const ROWS_PER_STATEMENT = 500;

async function insert(tx: Tx, pair: Pair, schema: string, rows: Record<string, unknown>[], lastId?: number): Promise<void> {
  const [table] = pair;
  const encoded = encodedColumns(pair);
  const decoded = rows.map((row) => Object.fromEntries(Object.entries(row).map(([name, value]) => [name, storable(encoded.includes(name) && value !== null ? JSON.parse(value as string) : value)])));
  const name = `${schema}.${getTableConfig(table).name}`;
  for (let i = 0; i < decoded.length; i += ROWS_PER_STATEMENT) {
    await tx.insert(table).values(decoded.slice(i, i + ROWS_PER_STATEMENT) as never).catch((error: unknown) => {
      // Without the values of the statement, which can be tokens and addresses of people.
      throw new Error(`${name}: ${describeError(error).message}`);
    });
  }
  if (lastId) await tx.execute(sql`select setval(pg_get_serial_sequence(${name}, 'id'), ${lastId})`);
}
