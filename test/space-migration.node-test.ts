import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SpaceDb } from "../src/core/texts";
import { migrateDatabase } from "../scripts/migrate-database";
import { listUntakenDeltas } from "../src/core/deltas";
import { acceptEvidence, changeProduct, connectRepository, listProducts, registerProduct } from "../src/core/products";
import { listRuleRecords } from "../src/core/rules";
import { reachOf } from "../src/core/spaces";
import { saveStatusReport } from "../src/core/status-report";
import { users } from "../src/db/schema";
import { databaseUrl } from "#test-env";
import { send, shop } from "./ci";
import { approvePending, inReadableSpace, spaceDb } from "./db";
import { takeDelta, askQuestion, changeRule, createRule, moveRule, withdrawPending, recordPullRequest } from "./core";

// Moving the existing products to the first space, on a database of its own. Node only: the scripts read files.
const url = databaseUrl().replace(/\/[^/]+$/, "/rulark_test_migration");
const folder = mkdtempSync(join(tmpdir(), "rulark-migrations-"));

async function admin(statement: string) {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  await client.query(statement);
  await client.end();
}

// The space migrations up to the last one that accepts readable text in a Rulark with accounts.
const spaceFolder = join(folder, "space");

function endBefore(migrations: string, tag: string) {
  const path = join(migrations, "meta/_journal.json");
  const journal = JSON.parse(readFileSync(path, "utf8")) as { entries: { tag: string }[] };
  writeFileSync(path, JSON.stringify({ ...journal, entries: journal.entries.slice(0, journal.entries.findIndex((e) => e.tag === tag)) }));
}

// One database for the whole file, emptied before each test. Dropping a database makes PostgreSQL write every change of the
// whole test run to disk first, which takes longer than a hook may.
const emptied = `DO $$ DECLARE name text; BEGIN
  FOR name IN SELECT nspname FROM pg_namespace WHERE nspname !~ '^pg_' AND nspname <> 'information_schema' LOOP EXECUTE format('DROP SCHEMA %I CASCADE', name); END LOOP;
  CREATE SCHEMA public;
  GRANT USAGE ON SCHEMA public TO PUBLIC;
END $$`;

// The shared migrations up to the last one before spaces.
beforeAll(async () => {
  await admin("drop database if exists rulark_test_migration with (force)");
  await admin("create database rulark_test_migration");
  cpSync("drizzle", folder, { recursive: true });
  endBefore(folder, "0011_spaces");
  endBefore(spaceFolder, "0011_settled_versions");
});
afterAll(() => rmSync(folder, { recursive: true }));

describe("moving the products to the first space", () => {
  let client: pg.Client;
  // Before the migration, the tables are in public.
  let db: SpaceDb;
  let before: Awaited<ReturnType<typeof kept>>;
  const merged = { number: 1, mergedAt: "2026-12-20T10:00:00Z", description: "Implements SHOP-001 v1" };
  const beto = { login: "Beto", userId: "beto" };

  // It creates and migrates a database while the other test files load the same server: about 6 s on a CI runner.
  beforeEach(async () => {
    client = new pg.Client({ connectionString: url });
    await client.connect();
    await client.query(emptied);
    db = spaceDb(client);
    await migrate(db, { migrationsFolder: folder });
    // The core writes and reads these columns, which later migrations of each space add.
    await client.query("alter table rules add column priority text not null default 'normal'");
    await client.query("alter table status_evidence add column product_id integer");
    await client.query("alter table rule_versions add column found_in_code text");
    await client.query("create table approval_withdrawals (id serial, version_id integer, withdrawn_by text, withdrawn_at timestamptz, reason text, outcome text, outcome_at timestamptz, outcome_by text, outcome_reason text, outcome_via text)");
    await client.query("alter table products add column restricted boolean not null default false, add column withdraw_until text not null default 'merged'");
    // And these, which record how each action came.
    const added = {
      rules: ["priority_by", "priority_via", "refinement_by", "refinement_via"],
      rule_versions: ["created_by", "created_via", "withdrawn_via"],
      version_questions: ["asked_via", "answered_via"],
      rule_moves: ["moved_via"],
      delta_takes: ["taken_via", "released_via", "pull_request_by", "pull_request_via"],
    };
    const alter = async (action: "add" | "drop") => {
      for (const [table, columns] of Object.entries(added)) await client.query(`alter table ${table} ${columns.map((c) => `${action} column ${c}${action === "add" ? " text" : ""}`).join(", ")}`);
    };
    await alter("add");

    // Not through the table of src/db, which has the columns that later shared migrations add.
    await client.query("insert into users (id, name, email) values ('beto', 'Beto', 'beto@example.com')");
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
    await saveStatusReport(db, { product, repositoryId: from.githubId, repository: from.name, runId: 1 }, { pullRequests: [merged], deployment: { id: 1, pullRequests: [1] }, tests: [{ name: "SHOP-001 v1", passed: true }] });
    // What was recorded before has none of it.
    await alter("drop");
    await alter("add");
    before = await kept(db);
    await alter("drop");
    await client.query("alter table rules drop column priority");
    await client.query("alter table status_evidence drop column product_id");
    await client.query("alter table rule_versions drop column found_in_code");
    await client.query("drop table approval_withdrawals");
    await client.query("alter table products drop column restricted, drop column withdraw_until");
  }, 30_000);
  afterEach(() => client.end());

  const kept = async (q: SpaceDb) => ({ rules: await listRuleRecords(q), products: await listProducts(q), deltas: await listUntakenDeltas(q, "SHOP") });
  // spaceFolder ends before columns that the core reads, so such a space has them only while it is read.
  const inFirstSpace = async () => {
    const { rows } = await client.query("select 1 from information_schema.columns where table_schema = 'space_1' and table_name = 'rule_versions' and column_name = 'found_in_code'");
    if (rows.length > 0) return inReadableSpace(db, 1, kept);
    await client.query("alter table space_1.rule_versions add column found_in_code text");
    try {
      return await inReadableSpace(db, 1, kept);
    } finally {
      await client.query("alter table space_1.rule_versions drop column found_in_code");
    }
  };

  it("keeps every product, Rule, version, question, move, take and mark, for the people who could sign in", async () => {
    const every = { version: 1 };
    expect(before.rules.find((r) => r.rule.id === "SHOP-001")!.rule.marks).toMatchObject({ merged: every, deployed: every, tested: every });
    await migrateDatabase(url, spaceFolder);
    const { rows } = await client.query<{ name: string }>("select relname as name from pg_class where relnamespace = 'space_1'::regnamespace and relkind = 'r'");
    // approval_withdrawals is newer than the spaces, so the move has nothing to bring to it.
    for (const { name } of rows.filter((r) => r.name !== "approval_withdrawals")) expect({ name, rows: (await client.query(`select 1 from space_1.${name} limit 1`)).rowCount }).toEqual({ name, rows: 1 });
    expect(await inFirstSpace()).toEqual(before);
    // The connections from before count against the other spaces.
    expect((await client.query("select space_id, name from public.space_repositories")).rows).toEqual([{ space_id: 1, name: shop.name }]);
    expect(await send(db, { pullRequests: [merged], deployment: { id: 2, pullRequests: [] } }, { runId: 2 })).toEqual([]);
    expect((await inFirstSpace()).rules.find((r) => r.rule.id === "SHOP-001")!.rule.marks.deployed).toBeNull();
    // Every member could do everything, and nobody gave them these roles.
    const { members } = await reachOf(db, beto, "web").members.list();
    expect(members.map((m) => [m.login, m.roles.map((r) => r.role).sort(), m.roles.some((r) => r.givenBy !== null)])).toEqual([["Beto", ["administers", "approves", "builds", "writes"], false]]);
    // A former prefix stays reserved.
    await expect(reachOf(db, beto, "web").own((space) => space.registerProduct({ name: "Other", prefix: "POST" }))).rejects.toThrow("Mail once had the prefix POST.");
  });

  it("lets the maintainer add a person as the README says, with who gave the roles", async () => {
    await migrateDatabase(url, spaceFolder);
    await db.insert(users).values({ id: "ana", name: "Ana", email: "ana@example.com", githubLogin: "ana" });
    const [, command] = /```sql\n(WITH person[^]*?)```/.exec(readFileSync("README.md", "utf8"))!;
    await client.query(command!.replace("<login>", "ana").replace("<your login>", "Beto"));
    const { members } = await reachOf(db, beto, "web").members.list();
    expect(members.map((m) => [m.login, m.roles.map((r) => r.givenBy)])).toEqual([["ana", Array(4).fill("Beto")], ["Beto", Array(4).fill(null)]]);
  });

  const oneOfEach = [
    ["rules", "idempotency_key"], ["rule_versions", "sentence"], ["rule_versions", "examples"], ["rule_versions", "reason"], ["rule_versions", "change_reason"], ["rule_versions", "withdrawn_reason"],
    ["version_questions", "reason"], ["version_questions", "answer"], ["rule_moves", "reason"], ["delta_takes", "release_reason"],
    ["approval_withdrawals", "reason"], ["approval_withdrawals", "outcome_reason"],
  ] as const;

  it("ends the encryption of existing text only when none is readable, and settled versions never change again", async () => {
    await migrateDatabase(url, spaceFolder);
    const write = (table: string, column: string, value: string) =>
      client.query(`update space_1.${table} set ${column} = ${column === "examples" ? "to_jsonb($1::text)" : "$1 || id"} where ${column} is not null`, [value]);
    await client.query("alter table space_1.rule_versions disable trigger user");
    await client.query("insert into space_1.approval_withdrawals (version_id, withdrawn_by, reason, outcome, outcome_at, outcome_reason) select id, 'Beto', 'Wrong.', 'replaced', now(), 'Changed.' from space_1.rule_versions where approved_at is not null");
    await client.query("alter table space_1.approval_withdrawals disable trigger user");
    await client.query("update space_1.rules set idempotency_key = id");
    await client.query("update space_1.rule_versions set reason = 'Because.'");
    await client.query("update space_1.version_questions set answer = 'Yes.', answered_by = 'Beto', answered_at = now()");
    await client.query("update space_1.delta_takes set release_reason = 'Later.', released_by = 'Beto', released_at = now()");
    for (const [table, column] of oneOfEach) await write(table, column, " enc:1:x");
    for (const [table, column] of oneOfEach) {
      await (column === "examples" ? client.query(`update space_1.rule_versions set examples = '["Readable."]' where examples is not null`) : write(table, column, "Readable."));
      await expect(migrateDatabase(url), `${table}.${column}`).rejects.toMatchObject({ cause: { message: expect.stringContaining("space_1 has text that is not encrypted") } });
      await write(table, column, " enc:1:x");
    }
    await client.query("alter table space_1.rule_versions enable trigger user");
    await client.query("alter table space_1.approval_withdrawals enable trigger user");
    await migrateDatabase(url);
    await client.query("set rulark.encrypting = 'on'");
    for (const change of ["update space_1.rule_versions set sentence = ' enc:1:y'", "delete from space_1.rule_versions"]) {
      await expect(client.query(`${change} where approved_at is not null`)).rejects.toMatchObject({ code: "23000" });
    }
    await expect(client.query("update space_1.approval_withdrawals set reason = ' enc:1:y'")).rejects.toMatchObject({ code: "23000" });
  });

  it("keeps the readable text of a Rulark without accounts", async () => {
    await client.query("delete from users");
    await migrateDatabase(url);
    expect(await inFirstSpace()).toEqual(before);
  });

  it("migrates every space on each deploy, and none when one of them fails", async () => {
    await migrateDatabase(url, spaceFolder);
    await db.insert(users).values({ id: "ana", name: "Ana", email: "ana@example.com" });
    await client.query("select rulark_create_space('Globex', 'ana')");
    const journal = JSON.parse(readFileSync(join(spaceFolder, "meta/_journal.json"), "utf8")) as { entries: { when: number }[] };
    const idx = journal.entries.length;
    writeFileSync(join(spaceFolder, "next.sql"), 'CREATE TABLE "added" ("rule" integer REFERENCES "public"."rules"("id"));');
    writeFileSync(join(spaceFolder, "meta/_journal.json"), JSON.stringify({ ...journal, entries: [...journal.entries, { idx, version: "7", when: journal.entries.at(-1)!.when + 1, tag: "next", breakpoints: true }] }));
    const added = async () => (await client.query("select c.relnamespace::regnamespace::text as space, relrowsecurity as closed from pg_class c where relname = 'added' and relkind = 'r' order by 1")).rows;

    await client.query("create view space_2.added as select 1");
    await expect(migrateDatabase(url, spaceFolder)).rejects.toMatchObject({ cause: { message: expect.stringContaining(`Migration ${idx} of space 2 failed`) } });
    expect(await added()).toEqual([]);

    await client.query("drop view space_2.added");
    await migrateDatabase(url, spaceFolder);
    expect(await added()).toEqual([{ space: "space_1", closed: true }, { space: "space_2", closed: true }]);
  });
});
