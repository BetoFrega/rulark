import pg from "pg";
import { sql } from "drizzle-orm";
import { approveRule, getRule, type Rule } from "../src/core/rules";
import { createDb, type Db } from "../src/db/client";
import { clientConfig } from "#test-env";

export async function withTestDb(): Promise<{ db: Db; close: () => Promise<void> }> {
  const client = new pg.Client(clientConfig());
  await client.connect();
  const db = createDb(client);
  await db.execute(sql`truncate status_evidence, rule_versions, rules, users, verifications, oauth_clients cascade`);
  return { db, close: () => client.end() };
}

// Approves what is pending now, as a person who just reviewed it would.
export async function approvePending(db: Db, id: string, by = "Beto"): Promise<Rule> {
  const { pending } = await getRule(db, id);
  return approveRule(db, id, { by, reviewed: pending ?? { sentence: "", examples: [], reason: null, changeReason: null } });
}
