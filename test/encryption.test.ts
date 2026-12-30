import { eq, sql } from "drizzle-orm";
import type pg from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { encryptTexts } from "../src/core/encrypt-texts";
import { type Person, reachOf } from "../src/core/spaces";
import { type Encryption, isSealed, type SpaceDb, textsOf } from "../src/core/texts";
import { createDb } from "../src/db/client";
import { spaces } from "../src/db/schema";
import { connectInFirstSpace, newSpace, withTestDb } from "./db";
import { createRule } from "./core";

const secret = "Zanzibar";
const sealing: Encryption = { masterKey: "test-master-key-not-for-production", sealing: true };

describe("the text of a space", () => {
  let db: SpaceDb;
  let close: () => Promise<void>;
  let ana: Person;
  let globex: number;

  beforeEach(async () => {
    ({ db, close } = await withTestDb());
    ({ id: globex, person: ana } = await newSpace(db, "Globex", "ana"));
  });
  afterEach(() => close());

  const own = (encryption?: Encryption) => reachOf(db, ana, "web", encryption).own;

  // Writes the secret in every field where people write, in a Rule with an approved, a withdrawn, a replaced and a pending version.
  const writeEverywhere = (encryption?: Encryption) =>
    own(encryption)(async (space) => {
      await space.registerProduct({ name: "Mail", prefix: "MAIL" });
      const input = { product: "MAIL", area: "Sending", sentence: `${secret} 1`, examples: [`${secret} 2`, "ação ✅"], reason: `${secret} 3`, idempotencyKey: `${secret} 4` };
      const { id, pending } = await space.createRule(input);
      await space.approveRule(id, pending!);
      await space.changeRule(id, { sentence: `${secret} 5`, changeReason: `${secret} 6` });
      await space.withdrawPending(id, { reason: `${secret} 7` });
      await space.changeRule(id, { examples: [], changeReason: `${secret} 8` });
      const asked = await space.askQuestion(id, { version: 3, reason: `${secret} 9` });
      await space.answerQuestion(id, { question: asked.pending!.questions[0]!.id, answer: `${secret} 10` });
      await space.changeRule(id, { reason: null, changeReason: `${secret} 11` });
      await space.takeDelta(id, 1);
      await space.releaseDelta(id, { version: 1, reason: `${secret} 12` });
      const other = await space.createRule({ product: "MAIL", area: "Sending", sentence: `${secret} 13` });
      await space.moveRule(other.id, "put_in_icebox", `${secret} 14`);
      // Both reasons of a withdrawn approval: its own, and the one that withdraws the version that waits again.
      const third = await space.createRule({ product: "MAIL", area: "Sending", sentence: `${secret} 16`, reason: `${secret} 21` });
      await space.approveRule(third.id, third.pending!);
      const changed = await space.changeRule(third.id, { sentence: `${secret} 17`, changeReason: `${secret} 18` });
      await space.approveRule(third.id, changed.pending!);
      await space.withdrawApproval(third.id, { version: 2, reason: `${secret} 19` });
      await space.withdrawPending(third.id, { reason: `${secret} 20` });
      return input;
    });

  const read = (encryption?: Encryption) => own(encryption)((space) => space.listRuleRecords());

  // Every column that can hold text, with its values, read directly in the database.
  const columns = async () => {
    const { rows } = await db.execute<{ table: string; column: string }>(
      sql`select table_name as "table", column_name as "column" from information_schema.columns where table_schema = ${`space_${globex}`} and data_type in ('text', 'jsonb', 'ARRAY', 'character varying') order by 1, 2`,
    );
    const found: { name: string; values: string[] }[] = [];
    for (const { table, column } of rows) {
      const { rows: cells } = await db.execute<{ value: string }>(sql`select ${sql.identifier(column)} #>> '{}' as value from (select to_jsonb(${sql.identifier(column)}) as ${sql.identifier(column)} from ${sql.identifier(`space_${globex}`)}.${sql.identifier(table)}) t where ${sql.identifier(column)} is not null`);
      found.push({ name: `${table}.${column}`, values: cells.map((c) => c.value) });
    }
    return found;
  };

  // The names, logins, addresses, kinds and evidence that ADR 0006 leaves readable. Add a column here only with a decision like that one.
  const readable = new Set([
    "approval_withdrawals.outcome", "approval_withdrawals.outcome_by", "approval_withdrawals.withdrawn_by",
    "delta_takes.pull_request", "delta_takes.released_by", "delta_takes.taken_by", "former_prefixes.prefix", "product_repositories.connected_by", "product_repositories.name",
    "products.name", "products.prefix", "products.withdraw_until", "rule_moves.moved_by", "rule_moves.to", "rule_versions.approved_by", "rule_versions.withdrawn_by", "rules.area", "rules.priority",
    "status_evidence.content", "status_evidence.kind", "status_evidence.repository", "version_questions.answered_by", "version_questions.asked_by",
    // Who did each action and how it came (RULARK-102): logins and a fixed list of words.
    "approval_withdrawals.outcome_via", "delta_takes.pull_request_by", "delta_takes.pull_request_via", "delta_takes.released_via", "delta_takes.taken_via", "rule_moves.moved_via", "rule_versions.created_by",
    "rule_versions.created_via", "rule_versions.withdrawn_via", "rules.priority_by", "rules.priority_via", "rules.refinement_by", "rules.refinement_via", "version_questions.answered_via", "version_questions.asked_via",
  ]);

  const expectAllEncrypted = async () => {
    for (const { name, values } of await columns()) {
      expect({ name, leaks: values.filter((v) => v.includes(secret)) }).toEqual({ name, leaks: [] });
      if (readable.has(name)) continue;
      expect({ name, written: values.length > 0, readable: values.filter((v) => !isSealed(v)) }).toEqual({ name, written: true, readable: [] });
    }
  };

  it("is not readable in the database, and reads as it was written (RULARK-073 v1) (fitness function)", async () => {
    await writeEverywhere(sealing);
    await expectAllEncrypted();
    const text = JSON.stringify(await read(sealing));
    for (let n = 1; n <= 14; n++) if (n !== 4) expect(text).toContain(`"${secret} ${n}"`);
    expect(text).toContain("ação ✅");
  });

  it("does not open with the key of another space, nor in another place (RULARK-073 v1)", async () => {
    await writeEverywhere(sealing);
    await db.execute(sql`update ${sql.identifier(`space_${globex}`)}.rule_moves set reason = (select reason from ${sql.identifier(`space_${globex}`)}.version_questions limit 1)`);
    await expect(read(sealing)).rejects.toThrow(/The encrypted text at \S.* does not open/);
    await close();

    ({ db, close } = await withTestDb());
    ({ id: globex, person: ana } = await newSpace(db, "Globex", "ana"));
    const { person: bob } = await newSpace(db, "Initech", "bob");
    await writeEverywhere(sealing);
    await reachOf(db, bob, "web", sealing).own((space) => space.registerProduct({ name: "Maps", prefix: "MAPS" }));
    await reachOf(db, bob, "web", sealing).own((space) => space.createRule({ product: "MAPS", area: "Any", sentence: "Any." }));
    await db.execute(sql`update spaces set text_key = (select text_key from spaces where name = 'Initech') where name = 'Globex'`);
    await expect(read(sealing)).rejects.toThrow("does not open the key of space");
  });

  it("is encrypted where it was readable, in steps, and reads the same", async () => {
    const input = await writeEverywhere();
    const before = await read();
    expect(await read({ ...sealing, sealing: false })).toEqual(before);

    const step = async () => {
      const { changed, failures } = await encryptTexts(db, sealing, 1);
      expect(failures).toEqual([]);
      return changed;
    };
    expect(await step()).toBe(1);
    expect(await read(sealing)).toEqual(before);
    while ((await step()) > 0);
    expect(await read(sealing)).toEqual(before);
    // The version that opens encrypted text and does not write it yet.
    expect(await read({ ...sealing, sealing: false })).toEqual(before);
    await expectAllEncrypted();

    // A retry still finds the Rule its key created.
    const again = await own(sealing)((space) => space.createRule(input).catch((error: Error) => error.message));
    expect(again).toMatchObject({ id: "MAIL-001" });
    const table = sql.identifier(`space_${globex}`);
    for (const change of [sql`update ${table}.rule_versions set sentence = ' enc:1:other' where approved_at is not null`, sql`delete from ${table}.rule_versions where approved_at is not null`]) {
      await expect(db.execute(change)).rejects.toMatchObject({ cause: { code: "23000" } });
    }
  });

  it("is encrypted also in a version that a server from before wrote partly readable, and in the other spaces when one fails", async () => {
    await writeEverywhere();
    while ((await encryptTexts(db, sealing, 10)).changed > 0);
    await own({ ...sealing, sealing: false })(async (space) => {
      await space.withdrawPending("MAIL-001", { reason: `${secret} 15` });
    });
    const broken = await newSpace(db, "Initech", "bob");
    await db.execute(sql`update spaces set text_key = ' enc:1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA' where id = ${broken.id}`);
    expect(await encryptTexts(db, sealing, 10)).toEqual({ changed: 1, failures: [{ space: broken.id, error: expect.any(Error) }] });
    await expectAllEncrypted();
    expect(JSON.stringify(await read(sealing))).toContain(`"${secret} 15"`);
  });

  it("lets only the work that encrypts replace a readable text of a settled version, and nothing else in it change", async () => {
    await writeEverywhere();
    const versions = sql`${sql.identifier(`space_${globex}`)}.rule_versions`;
    const approved = sql`where approved_at is not null`;
    const refused = (set: ReturnType<typeof sql>) => expect(db.execute(sql`update ${versions} set ${set} ${approved}`)).rejects.toMatchObject({ cause: { code: "23000" } });
    await refused(sql`sentence = ' enc:1:x'`);
    await db.execute(sql`set rulark.encrypting = 'on'`);
    await refused(sql`sentence = 'Changed.'`);
    await refused(sql`sentence = ' enc:1:x', reason = null`);
    await refused(sql`sentence = ' enc:1:x', change_reason = ' enc:1:x'`);
    await refused(sql`sentence = ' enc:1:x', approved_by = 'Eve'`);
    // The version before this one can leave a version partly encrypted.
    await db.execute(sql`update ${versions} set sentence = ' enc:1:x' ${approved}`);
    await refused(sql`sentence = ' enc:1:y'`);
    await refused(sql`sentence = 'Readable again.'`);
    await db.execute(sql`update ${versions} set examples = '" enc:1:x"', reason = ' enc:1:x' ${approved}`);
    await expect(db.execute(sql`delete from ${versions} ${approved}`)).rejects.toMatchObject({ cause: { code: "23000" } });
  });

  it("does not open with the valid key of another space, in the same place (RULARK-073 v1)", async () => {
    const { id: initech } = await newSpace(db, "Initech", "bob");
    const [own, other] = [await textsOf(db, globex, null, sealing), await textsOf(db, initech, null, sealing)];
    const sealed = await own.seal(secret, "here");
    expect(await own.open(sealed, "here")).toBe(secret);
    await expect(other.open(sealed, "here")).rejects.toThrow("The encrypted text at here does not open");
  });

  it("keeps the first key when two requests create one at once", async () => {
    const client = await connectInFirstSpace();
    try {
      await db.execute(sql`begin`);
      const first = await textsOf(db, globex, null, sealing);
      const waiting = textsOf(createDb(client), globex, null, sealing);
      await vi.waitFor(async () => expect((await db.execute(sql`select from pg_locks where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))`)).rowCount).toBe(1));
      await db.execute(sql`commit`);
      const [row] = await db.select({ textKey: spaces.textKey }).from(spaces).where(eq(spaces.id, globex));
      const sealed = await first.seal(secret, "here");
      for (const texts of [await waiting, await textsOf(db, globex, row!.textKey, sealing)]) expect(await texts.open(sealed, "here")).toBe(secret);
    } finally {
      await client.end();
    }
  });

  it("reaches a request that was already reading when the first encrypted one is stored", async () => {
    const client = await connectInFirstSpace();
    try {
      await own()((space) => space.registerProduct({ name: "Mail", prefix: "MAIL" }));
      const found = await own({ ...sealing, sealing: false })(async (space) => {
        await reachOf(createDb(client), ana, "web", sealing).own((other) => other.createRule({ product: "MAIL", area: "Sending", sentence: secret, examples: [secret] }));
        return space.listRuleRecords();
      });
      expect(found).toMatchObject([{ rule: { pending: { sentence: secret, examples: [secret] } } }]);
    } finally {
      await client.end();
    }
  });

  it("does not take a readable text for an encrypted one, also when a server from before stored it", async () => {
    const lookalike = "enc:1: marks encrypted text.";
    await own()((space) => space.registerProduct({ name: "Mail", prefix: "MAIL" }));
    const { id } = await own()((space) => space.createRule({ product: "MAIL", area: "Sending", sentence: lookalike, examples: [lookalike], reason: ` ${lookalike}`, idempotencyKey: lookalike }));
    await own(sealing)((space) => space.createRule({ product: "MAIL", area: "Sending", sentence: "Encrypted." }));
    for (const encryption of [sealing, { ...sealing, sealing: false }]) {
      expect((await own(encryption)((space) => space.getRule(id))).pending).toMatchObject({ sentence: lookalike, examples: [lookalike], reason: lookalike });
    }
    expect((await encryptTexts(db, sealing, 10)).changed).toBe(1);
    expect((await own(sealing)((space) => space.getRule(id))).pending).toMatchObject({ sentence: lookalike, examples: [lookalike], reason: lookalike });
  });

  it("finds the Rule that an idempotency key created, while versions that encrypt and do not encrypt run together", async () => {
    const input = (n: number) => ({ product: "MAIL", area: "Keys", sentence: `Key ${n}.`, idempotencyKey: `key ${n}` });
    const opening = { ...sealing, sealing: false };
    await own(sealing)((space) => space.registerProduct({ name: "Mail", prefix: "MAIL" }));
    const encrypted = await own(sealing)((space) => space.createRule(input(1)));
    const readable = await own(opening)((space) => space.createRule(input(2)));
    expect((await own(opening)((space) => space.createRule(input(1)))).id).toBe(encrypted.id);
    expect((await own(sealing)((space) => space.createRule(input(2)))).id).toBe(readable.id);
  });

  it("refuses a sentence that the Area already has, encrypted or not", async () => {
    await writeEverywhere();
    const repeat = own(sealing)((space) => space.createRule({ product: "MAIL", area: "Sending", sentence: `${secret} 13` }));
    await expect(repeat).rejects.toThrow("MAIL-002 in Area Sending already has this sentence.");
    await own(sealing)((space) => space.createRule({ product: "MAIL", area: "Sending", sentence: "Encrypted." }));
    await expect(own(sealing)((space) => space.createRule({ product: "MAIL", area: "Sending", sentence: "Encrypted." }))).rejects.toThrow("already has this sentence.");
  });

  it("gets from the database only the encrypted sentences of an Area to compare with a new one", async () => {
    const candidates = async (sentence: string) => {
      const query = vi.spyOn((db as unknown as { $client: pg.Client }).$client, "query");
      await createRule(db, { product: "SHOP", area: "Checkout", sentence });
      const lookups = query.mock.calls.flatMap(([q], i) => (/"sentence" like/.test((q as unknown as pg.QueryConfig).text) ? [query.mock.results[i]!.value as unknown as Promise<pg.QueryResult>] : []));
      query.mockRestore();
      expect(lookups).toHaveLength(1);
      return (await lookups[0]!).rowCount;
    };
    for (const sentence of ["First.", "Second."]) expect(await candidates(sentence)).toBe(0);
    const first: Person = { login: "Beto", userId: null };
    const { id } = await reachOf(db, first, "web", sealing).own((space) => space.createRule({ product: "SHOP", area: "Checkout", sentence: "Encrypted." }));
    expect(id).toBe("SHOP-003");
    db.texts = await textsOf(db, 1, (await db.select({ textKey: spaces.textKey }).from(spaces).where(eq(spaces.id, 1)))[0]!.textKey, { ...sealing, sealing: false });
    expect(await candidates("Fourth.")).toBe(1);
  });

  it("stays closed without the master key or with a wrong one", async () => {
    await writeEverywhere(sealing);
    const before = await read(sealing);
    await expect(read()).rejects.toThrow("This space has a key for its text, which only a Rulark with sign-in and the master key opens.");
    const wrong = { ...sealing, masterKey: "another-test-master-key-not-for-production" };
    await expect(read(wrong)).rejects.toThrow("RULARK_MASTER_KEY does not open the key of space");
    // Nor does a wrong one make the key of a space that has none yet.
    const { person: bob } = await newSpace(db, "Initech", "bob");
    await expect(reachOf(db, bob, "web", wrong).own((space) => space.listProducts())).rejects.toThrow("RULARK_MASTER_KEY does not open the key of space");
    expect(await read(sealing)).toEqual(before);
  });
});
