import pg from "pg";
import { sql } from "drizzle-orm";
import { registerProduct } from "../src/core/products";
import { approveRule, getRule, type Rule } from "../src/core/rules";
import { createDb, type Db } from "../src/db/client";
import { clientConfig } from "#test-env";

// Every test starts with one product, Bookshop, and no Rules.
export async function withTestDb(): Promise<{ db: Db; close: () => Promise<void> }> {
  const client = new pg.Client(clientConfig());
  await client.connect();
  const db = createDb(client);
  await db.execute(sql`truncate status_evidence, rule_versions, products, users, verifications, oauth_clients cascade`);
  await registerProduct(db, { name: "Bookshop", prefix: "SHOP" });
  return { db, close: () => client.end() };
}

// Approves what is pending now, as a person who just reviewed it would.
export async function approvePending(db: Db, id: string, by = "Beto"): Promise<Rule> {
  const { pending } = await getRule(db, id);
  return approveRule(db, id, { by, reviewed: pending ?? { sentence: "", examples: [], reason: null, changeReason: null } });
}
