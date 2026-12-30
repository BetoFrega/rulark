import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import type { DurableObjectNamespace, DurableObjectStorage } from "@cloudflare/workers-types";
import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { openSpaceDatabase } from "../../src/db/space-sqlite";
import { approvalWithdrawals, productMembers, productRoles, products, rules, ruleVersions, spaceMembers, spaceRoles } from "../../src/db/space-sqlite-schema";

type Space = { SPACE: DurableObjectNamespace };
type Database = Awaited<ReturnType<typeof openSpaceDatabase>>;

// A space with one Rule, whose version 1 is approved and version 2 waits.
function inSpace<T>(name: string, work: (db: Database, storage: DurableObjectStorage) => Promise<T>): Promise<T> {
  const namespace = (env as unknown as Space).SPACE;
  return runInDurableObject(namespace.get(namespace.idFromName(name)), async (_instance, state) => {
    const db = await openSpaceDatabase(state.storage);
    await db.insert(products).values({ name: "Shop", prefix: "SHOP" });
    await db.insert(rules).values({ productId: 1, number: 1, area: "Cart" });
    await db.insert(ruleVersions).values([
      { ruleId: 1, number: 1, sentence: "One.", examples: ["a"], approvedAt: new Date(), approvedBy: "ana" },
      { ruleId: 1, number: 2, sentence: "Two." },
    ]);
    return work(db, state.storage);
  });
}

const settled = "an approved, withdrawn or replaced rule version cannot be changed or deleted";

test("an approved version cannot be changed, deleted or replaced, and a waiting one can change", async () => {
  await inSpace("versions", async (db, storage) => {
    const sql = (query: string) => () => storage.sql.exec(query);
    expect(sql("UPDATE rule_versions SET sentence = 'x' WHERE number = 1")).toThrow(settled);
    expect(sql("DELETE FROM rule_versions WHERE number = 1")).toThrow(settled);
    expect(sql("INSERT OR REPLACE INTO rule_versions (rule_id, number, sentence) VALUES (1, 1, 'x')")).toThrow(settled);
    expect(sql("UPDATE OR REPLACE rule_versions SET number = 1 WHERE number = 2")).toThrow(settled);
    expect(sql("UPDATE OR REPLACE rule_versions SET rowid = 1 WHERE number = 2")).toThrow(settled);
    await db.update(ruleVersions).set({ sentence: "Two, changed." }).where(eq(ruleVersions.number, 2));
    const versions = await db.select().from(ruleVersions).orderBy(ruleVersions.number);
    expect(versions.map((v) => [v.sentence, v.examples])).toEqual([["One.", ["a"]], ["Two, changed.", []]]);
    expect(Math.abs(Date.now() - versions[1]!.createdAt.getTime())).toBeLessThan(60_000);
  });
});

test("a withdrawal of an approval changes only to say how it ended, once", async () => {
  await inSpace("withdrawals", async (db, storage) => {
    const kept = "the withdrawal of an approval cannot be changed or deleted";
    const sql = (query: string) => () => storage.sql.exec(query);
    await db.insert(approvalWithdrawals).values({ versionId: 1, withdrawnBy: "ana", reason: "Wrong." });
    expect(sql("UPDATE approval_withdrawals SET reason = 'x'")).toThrow(kept);
    await db.update(approvalWithdrawals).set({ outcome: "approved", outcomeAt: new Date() });
    expect(sql("UPDATE approval_withdrawals SET outcome = 'withdrawn'")).toThrow(kept);
    expect(sql("DELETE FROM approval_withdrawals")).toThrow(kept);
    expect(sql("INSERT OR REPLACE INTO approval_withdrawals (id, version_id, withdrawn_by, reason) VALUES (1, 1, 'x', 'x')")).toThrow(kept);
  });
});

test("the database refuses what the PostgreSQL one refuses", async () => {
  await inSpace("checks", async (_db, storage) => {
    const sql = (query: string) => () => storage.sql.exec(query);
    expect(sql("INSERT INTO products (name, prefix) VALUES ('A', 'ab1')")).toThrow("products_prefix_letters");
    expect(sql("INSERT INTO rule_versions (rule_id, number, sentence) VALUES (1, 3, 'x')")).toThrow("UNIQUE");
    expect(sql("INSERT INTO rules (product_id, number, area) VALUES (9, 1, 'x')")).toThrow("FOREIGN KEY");
    expect(sql("UPDATE rule_versions SET withdrawn_at = 1 WHERE number = 2")).toThrow("rule_versions_withdrawal_complete");
  });
});

test("removing a member removes their roles", async () => {
  await inSpace("members", async (db) => {
    await db.insert(spaceMembers).values({ userId: "u1" });
    await db.insert(spaceRoles).values({ userId: "u1", role: "writes" });
    await db.insert(productMembers).values({ userId: "u1", productId: 1 });
    await db.insert(productRoles).values({ userId: "u1", productId: 1, role: "writes", givenBy: "ana" });
    await db.delete(spaceMembers);
    expect([await db.select().from(spaceRoles), await db.select().from(productMembers), await db.select().from(productRoles)]).toEqual([[], [], []]);
  });
});

test("opening a space again keeps what it holds", async () => {
  await inSpace("again", async (_db, storage) => {
    const db = await openSpaceDatabase(storage);
    expect(await db.select().from(ruleVersions)).toHaveLength(2);
  });
});
