import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { migrateDatabase } from "../scripts/migrate-database";
import { listUntakenDeltas, recordPullRequest, takeDelta } from "../src/core/deltas";
import { acceptEvidence, changeProduct, connectRepository, listProducts, registerProduct } from "../src/core/products";
import { askQuestion, changeRule, createRule, listRuleRecords, moveRule, withdrawPending } from "../src/core/rules";
import { inSpace, reachOf } from "../src/core/spaces";
import { saveStatusReport } from "../src/core/status-report";
import { createDb, type Db } from "../src/db/client";
import { users } from "../src/db/schema";
import { databaseUrl } from "#test-env";
import { send, shop } from "./ci";
import { approvePending } from "./db";

// Moving the existing products to the first space, on a database of its own. Node only: the scripts read files.
const url = databaseUrl().replace(/\/[^/]+$/, "/rulark_test_migration");
const folder = mkdtempSync(join(tmpdir(), "rulark-migrations-"));

async function admin(statement: string) {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  await client.query(statement);
  await client.end();
}

// The shared migrations up to the last one before spaces.
beforeAll(() => {
  cpSync("drizzle", folder, { recursive: true });
  const path = join(folder, "meta/_journal.json");
  const journal = JSON.parse(readFileSync(path, "utf8")) as { entries: { tag: string }[] };
  const at = journal.entries.findIndex((e) => e.tag === "0011_spaces");
  writeFileSync(path, JSON.stringify({ ...journal, entries: journal.entries.slice(0, at) }));
});
afterAll(async () => {
  rmSync(folder, { recursive: true });
  await admin("drop database if exists rulark_test_migration with (force)");
});

describe("moving the products to the first space", () => {
  let client: pg.Client;
  // Reads and writes the tables by their names in public, as the server from before spaces does.
  let db: Db;
  const merged = { number: 1, mergedAt: "2026-12-20T10:00:00Z", description: "Implements SHOP-001 v1" };
  const beto = { login: "Beto", userId: "beto" };

  beforeEach(async () => {
    await admin("drop database if exists rulark_test_migration with (force)");
    await admin("create database rulark_test_migration");
    client = new pg.Client({ connectionString: url });
    await client.connect();
    db = createDb(client);
    await migrate(db, { migrationsFolder: folder });

    await db.insert(users).values({ id: "beto", name: "Beto", email: "beto@example.com" });
    await registerProduct(db, { name: "Mail", prefix: "POST" });
    await changeProduct(db, "POST", { prefix: "MAIL" });
    await registerProduct(db, { name: "Bookshop", prefix: "SHOP" });
    await connectRepository(db, "SHOP", { repository: shop.name, by: "Beto" });
    const rule = (sentence: string) => createRule(db, { product: "SHOP", area: "Checkout", sentence, examples: ["Given \"ação\", when\nit moves, then it stays."] });
    const { id } = await rule("Approved, then changed.");
    await approvePending(db, id);
    await takeDelta(db, id, { version: 1, by: "Beto" });
    await recordPullRequest(db, id, { version: 1, pullRequest: "https://github.com/acme/shop/pull/1" });
    await changeRule(db, id, { sentence: "Changed.", changeReason: "Why" });
    await askQuestion(db, id, { version: 2, by: "Beto", reason: "Is it?" });
    await withdrawPending(db, id, { by: "Beto", reason: "No." });
    await moveRule(db, (await rule("Set aside.")).id, "put_in_icebox", { by: "Beto", reason: "Later." });
    const from = { githubId: Number(shop.id), name: shop.name };
    const product = (await acceptEvidence(db, "SHOP", from))!;
    await saveStatusReport(db, { product, repositoryId: from.githubId, repository: from.name, runId: 1 }, { pullRequests: [merged], deployment: null });
  });
  afterEach(() => client.end());

  const kept = async (q: Parameters<typeof listProducts>[0]) => ({ rules: await listRuleRecords(q), products: await listProducts(q), deltas: await listUntakenDeltas(q, "SHOP") });
  const inFirstSpace = () => inSpace(db, 1, kept);

  it("keeps every product, Rule, version, question, move, take and mark, for the people who could sign in", async () => {
    const before = await kept(db);
    expect(before.rules.map((r) => r.rule.marks.merged !== null)).toContain(true);
    await migrateDatabase(url);
    const { rows } = await client.query<{ name: string }>("select relname as name from pg_class where relnamespace = 'space_1'::regnamespace and relkind = 'r'");
    for (const { name } of rows) expect({ name, rows: (await client.query(`select 1 from space_1.${name} limit 1`)).rowCount }).toEqual({ name, rows: 1 });
    expect(await inFirstSpace()).toEqual(before);
    expect(await send(db, { pullRequests: [merged], deployment: { id: 1, pullRequests: [1] } }, { runId: 2 })).toEqual([]);
    expect((await inFirstSpace()).rules.find((r) => r.rule.id === "SHOP-001")!.rule.marks.deployed).not.toBeNull();
    // Every member could do everything, and nobody gave them these roles.
    const { members } = await reachOf(db, beto).members.list();
    expect(members.map((m) => [m.login, m.roles.map((r) => r.role).sort(), m.roles.some((r) => r.givenBy !== null)])).toEqual([["Beto", ["administers", "approves", "builds", "writes"], false]]);
    // A former prefix stays reserved.
    await expect(reachOf(db, beto).own((space) => space.registerProduct({ name: "Other", prefix: "POST" }))).rejects.toThrow("Mail once had the prefix POST.");
  });

  it("lets the server from before spaces read and write until the new one is published", async () => {
    const before = await kept(db);
    await migrateDatabase(url);
    expect(await kept(db)).toEqual(before);
    await registerProduct(db, { name: "Late", prefix: "LATE" });
    await connectRepository(db, "LATE", { repository: "acme/late", by: "Beto" });
    const { id } = await createRule(db, { product: "LATE", area: "Checkout", sentence: "Written meanwhile." });
    await approvePending(db, id);
    await takeDelta(db, id, { version: 1, by: "Beto" });
    await moveRule(db, "SHOP-002", "take_out_of_icebox", { by: "Beto", reason: "Now." });
    expect(await inFirstSpace()).toEqual(await kept(db));
    await expect(client.query("update rule_versions set sentence = 'Changed.' where approved_at is not null")).rejects.toMatchObject({ code: "23000" });
  });

  it("makes a change to a product wait for the server from before spaces, so both cannot connect one repository", async () => {
    await migrateDatabase(url);
    const other = new pg.Client({ connectionString: url });
    await other.connect();
    try {
      await other.query("set lock_timeout = '200ms'");
      const connectMail = () => inSpace(createDb(other), 1, (tx) => connectRepository(tx, "MAIL", { repository: "ACME/late", by: "Beto" }));
      await registerProduct(db, { name: "Late", prefix: "LATE" });
      // What that server runs to connect a repository, with its lock written out.
      await client.query(`begin; select pg_advisory_xact_lock(hashtext('products'));
        insert into product_repositories (product_id, name, connected_by, connected_at) select id, 'acme/late', 'Beto', now() from products where prefix = 'LATE'`);
      await expect(connectMail()).rejects.toMatchObject({ cause: { code: "55P03" } });
      await client.query("commit");
      await expect(connectMail()).rejects.toThrow("already connected to Late (LATE)");
    } finally {
      await other.end();
    }
  });

  it("can be undone, with what was written after it, and done again", async () => {
    await migrateDatabase(url);
    await createRule(db, { product: "MAIL", area: "Sending", sentence: "Written after." });
    const before = await kept(db);
    await client.query(`begin; ${readFileSync("scripts/undo-spaces.sql", "utf8")} commit;`);
    expect(await kept(db)).toEqual(before);
    expect((await client.query("select 1 from pg_namespace where nspname like 'space_%'")).rows).toEqual([]);
    await migrateDatabase(url);
    expect(await inFirstSpace()).toEqual(before);
  });

  it("is not undone once someone's roles changed, and an earlier server leaves them as they are", async () => {
    await migrateDatabase(url);
    const { members } = reachOf(db, beto);
    await members.setRoles("beto", { roles: ["writes", "administers"], shown: ["writes", "approves", "builds", "administers"] });
    const before = await members.list();
    // What the server from before spaces does until the current one returns.
    await createRule(db, { product: "MAIL", area: "Sending", sentence: "Written meanwhile." });
    await expect(client.query(`begin; ${readFileSync("scripts/undo-spaces.sql", "utf8")} commit;`)).rejects.toThrow("The members or their roles changed");
    await client.query("rollback");
    await migrateDatabase(url);
    expect(await members.list()).toEqual(before);
  });

  it("lets the maintainer add a person as the README says, with who gave the roles", async () => {
    await migrateDatabase(url);
    await db.insert(users).values({ id: "ana", name: "Ana", email: "ana@example.com", githubLogin: "ana" });
    const [, command] = /```sql\n(WITH person[^]*?)```/.exec(readFileSync("README.md", "utf8"))!;
    await client.query(command!.replace("<login>", "ana").replace("<your login>", "Beto"));
    const { members } = await reachOf(db, beto).members.list();
    expect(members.map((m) => [m.login, m.roles.map((r) => r.givenBy)])).toEqual([["ana", Array(4).fill("Beto")], ["Beto", Array(4).fill(null)]]);
  });

  it("migrates every space on each deploy, and none when one of them fails", async () => {
    await migrateDatabase(url);
    await db.insert(users).values({ id: "ana", name: "Ana", email: "ana@example.com" });
    await client.query("select rulark_create_space('Globex', 'ana')");
    const next = join(folder, "space");
    writeFileSync(join(next, "0001_next.sql"), 'CREATE TABLE "added" ("rule" integer REFERENCES "public"."rules"("id"));');
    const journal = JSON.parse(readFileSync(join(next, "meta/_journal.json"), "utf8")) as { entries: { when: number }[] };
    writeFileSync(join(next, "meta/_journal.json"), JSON.stringify({ ...journal, entries: [...journal.entries, { idx: 1, version: "7", when: journal.entries[0]!.when + 1, tag: "0001_next", breakpoints: true }] }));
    const added = async () => (await client.query("select c.relnamespace::regnamespace::text as space, relrowsecurity as closed from pg_class c where relname = 'added' and relkind = 'r' order by 1")).rows;

    await client.query("create view space_2.added as select 1");
    await expect(migrateDatabase(url, next)).rejects.toMatchObject({ cause: { message: expect.stringContaining("Migration 1 of space 2 failed") } });
    expect(await added()).toEqual([]);

    await client.query("drop view space_2.added");
    await migrateDatabase(url, next);
    expect(await added()).toEqual([{ space: "space_1", closed: true }, { space: "space_2", closed: true }]);
  });
});
