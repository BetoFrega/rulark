import pg from "pg";
import { ne, sql } from "drizzle-orm";
import { registerProduct } from "../src/core/products";
import { approveRule, getRule, type Rule } from "../src/core/rules";
import { createDb, type Db } from "../src/db/client";
import type { Person } from "../src/core/reach";
import { inSpace } from "../src/core/spaces";
import { readableTexts, type SpaceDb, type SpaceTx, viewOf } from "../src/core/texts";
import { spaces, users } from "../src/db/schema";
import { clientConfig } from "#test-env";

// Every test starts with one space, one product in it, Bookshop, and no Rules. The core is called on this connection as in the
// first space; the app opens a space on its own.
export async function withTestDb(): Promise<{ db: SpaceDb; close: () => Promise<void> }> {
  const client = await connectInFirstSpace();
  const db = spaceDb(client);
  const others = await db.select({ id: spaces.id }).from(spaces).where(ne(spaces.id, 1));
  for (const { id } of others) await db.execute(sql.raw(`drop schema space_${id} cascade`));
  await db.delete(spaces).where(ne(spaces.id, 1));
  await db.update(spaces).set({ name: "Rulark", textKey: null, blockedAt: null, deletesAt: null, deletionCanceledBy: null, deletionCanceledAt: null });
  await db.execute(sql`truncate status_evidence, rule_versions, products, users, verifications, oauth_clients, space_prefixes, space_repositories, cloud_waitlist, cloud_emails cascade`);
  await registerProduct(db, { name: "Bookshop", prefix: "SHOP" });
  return { db, close: () => client.end() };
}

// For the core, which here keeps every text readable.
export function spaceDb(client: pg.Client): SpaceDb {
  return viewOf(createDb(client), { texts: readableTexts, visible: undefined });
}

// The core in any space, keeping every text readable too.
export function inReadableSpace<T>(db: Db, space: number, work: (tx: SpaceTx) => Promise<T>): Promise<T> {
  return inSpace(db, space, (tx) => work(viewOf(tx, { texts: readableTexts, visible: undefined })));
}

// Creates a space with a new person as its only member. The database is on withTestDb's connection.
export async function newSpace(db: Db, name: string, login: string): Promise<{ id: number; person: Person }> {
  await db.insert(users).values({ id: login, name: login, email: `${login}@example.com`, githubLogin: login });
  const { rows } = await db.execute<{ id: number }>(sql`select rulark_create_space(${name}, ${login}) as id`);
  return { id: rows[0]!.id, person: { login, userId: login } };
}

export async function connectInFirstSpace(): Promise<pg.Client> {
  const client = new pg.Client(clientConfig());
  await client.connect();
  await client.query("set search_path = space_1, public");
  return client;
}

// Approves what is pending now, as a person who just reviewed it would.
export async function approvePending(db: SpaceDb, id: string, by = "Beto"): Promise<Rule> {
  const { pending } = await getRule(db, id);
  return approveRule(db, id, { by, reviewed: pending ?? { sentence: "", examples: [], reason: null, changeReason: null, approvalWithdrawals: [] } });
}
