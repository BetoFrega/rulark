import pg from "pg";
import { ne, sql } from "drizzle-orm";
import { registerProduct } from "../src/core/products";
import { approveRule, getRule, type Rule, type Tx } from "../src/core/rules";
import { createDb, type Db } from "../src/db/client";
import type { Person } from "../src/core/spaces";
import { spaces, users } from "../src/db/schema";
import { clientConfig } from "#test-env";

// Every test starts with one space, one product in it, Bookshop, and no Rules. The core is called on this connection as in the
// first space; the app opens a space on its own.
export async function withTestDb(): Promise<{ db: Db; close: () => Promise<void> }> {
  const client = await connectInFirstSpace();
  const db = createDb(client);
  const others = await db.select({ id: spaces.id }).from(spaces).where(ne(spaces.id, 1));
  for (const { id } of others) await db.execute(sql.raw(`drop schema space_${id} cascade`));
  await db.delete(spaces).where(ne(spaces.id, 1));
  await db.execute(sql`truncate status_evidence, rule_versions, products, users, verifications, oauth_clients, space_prefixes cascade`);
  await registerProduct(db, { name: "Bookshop", prefix: "SHOP" });
  return { db, close: () => client.end() };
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
export async function approvePending(db: Db | Tx, id: string, by = "Beto"): Promise<Rule> {
  const { pending } = await getRule(db, id);
  return approveRule(db, id, { by, reviewed: pending ?? { sentence: "", examples: [], reason: null, changeReason: null } });
}
