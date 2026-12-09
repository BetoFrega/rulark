import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { approveRule, createRule, getRule, InvalidRule, listAreas, listRules, NothingToApprove, RuleNotFound } from "../src/core/rules";
import type { Db } from "../src/db/client";
import { withTestDb } from "./db";

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await withTestDb());
});
afterEach(async () => {
  await close();
});

describe("creating a rule", () => {
  it("returns a RULE-NNN id and a pending first version", async () => {
    const rule = await createRule(db, {
      area: "Rules",
      sentence: "An approved rule version never changes.",
      examples: ["Given RULE-001 approved at v1, when someone edits it, then v1 stays the same."],
      reason: "Readers must be able to trust what was approved.",
    });

    expect(rule.id).toMatch(/^RULE-\d{3,}$/);
    expect(rule.status).toBe("pending");
    expect(rule.approved).toBeNull();
    expect(rule.pending).toMatchObject({
      number: 1,
      sentence: "An approved rule version never changes.",
      examples: ["Given RULE-001 approved at v1, when someone edits it, then v1 stays the same."],
      reason: "Readers must be able to trust what was approved.",
    });
  });

  it("gives each rule its own id", async () => {
    const first = await createRule(db, { area: "A", sentence: "One." });
    const second = await createRule(db, { area: "A", sentence: "Two." });
    expect(second.id).not.toBe(first.id);
  });

  it.each([
    [{ area: " ", sentence: "Something." }],
    [{ area: "A", sentence: "  " }],
    [{ area: "A", sentence: "Something.", examples: [""] }],
  ])("rejects blank fields %#", async (input) => {
    await expect(createRule(db, input)).rejects.toBeInstanceOf(InvalidRule);
  });
});

describe("reading rules", () => {
  it("reads a rule back by id, case-insensitively", async () => {
    const created = await createRule(db, { area: "Checkout", sentence: "Totals include tax." });
    expect(await getRule(db, created.id)).toEqual(created);
    expect(await getRule(db, created.id.toLowerCase())).toEqual(created);
  });

  it("reports an unknown id as not found, even past the database's integer range", async () => {
    await expect(getRule(db, "RULE-999999")).rejects.toBeInstanceOf(RuleNotFound);
    await expect(getRule(db, "RULE-99999999999")).rejects.toBeInstanceOf(RuleNotFound);
  });

  it("rejects a malformed id", async () => {
    await expect(getRule(db, "nope")).rejects.toBeInstanceOf(InvalidRule);
  });

  it("lists areas and rules, optionally by area", async () => {
    await createRule(db, { area: "Checkout", sentence: "Totals include tax." });
    await createRule(db, { area: "Rules", sentence: "Ids are never reused." });

    expect(await listAreas(db)).toEqual(["Checkout", "Rules"]);
    const all = await listRules(db);
    expect(all.map((r) => r.sentence)).toEqual(["Totals include tax.", "Ids are never reused."]);
    const checkout = await listRules(db, { area: "Checkout" });
    expect(checkout).toEqual([
      { id: all[0]!.id, area: "Checkout", sentence: "Totals include tax.", status: "pending" },
    ]);
  });
});

describe("approving a rule", () => {
  it("approves the pending version and records who and when", async () => {
    const rule = await createRule(db, { area: "Rules", sentence: "Only a person approves a Rule." });
    const before = Date.now();

    const approved = await approveRule(db, rule.id, "Beto");

    expect(approved).toMatchObject({ id: rule.id, status: "approved", pending: null });
    expect(approved.approved).toMatchObject({ number: 1, sentence: "Only a person approves a Rule.", approvedBy: "Beto" });
    expect(approved.approved!.approvedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(await getRule(db, rule.id)).toEqual(approved);
  });

  it("changes nothing and says so when there is no pending version", async () => {
    const rule = await createRule(db, { area: "Rules", sentence: "Once." });
    const approved = await approveRule(db, rule.id, "Beto");

    const second = approveRule(db, rule.id, "Someone else");
    await expect(second).rejects.toBeInstanceOf(NothingToApprove);
    await expect(second).rejects.toThrow(`${rule.id} has no pending version to approve`);
    expect(await getRule(db, rule.id)).toEqual(approved);
  });

  it("reports an unknown id as not found and needs an approver", async () => {
    await expect(approveRule(db, "RULE-999", "Beto")).rejects.toBeInstanceOf(RuleNotFound);
    const rule = await createRule(db, { area: "A", sentence: "Something." });
    await expect(approveRule(db, rule.id, " ")).rejects.toBeInstanceOf(InvalidRule);
  });
});

describe("approved versions (fitness function)", () => {
  it("the database refuses to change or delete an approved version", async () => {
    const rule = await createRule(db, { area: "A", sentence: "Original." });
    await approveRule(db, rule.id, "Beto");

    const refused = { cause: expect.objectContaining({ message: expect.stringMatching(/cannot be changed/) }) };
    await expect(db.execute(sql`update rule_versions set sentence = 'Changed.'`)).rejects.toMatchObject(refused);
    await expect(db.execute(sql`delete from rule_versions`)).rejects.toMatchObject(refused);
    expect((await getRule(db, rule.id)).approved?.sentence).toBe("Original.");
  });
});
