import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { approveRule, approvedHistory, changeRule, createRule, delta, getRule, InvalidRule, listAreas, listRules, NothingToApprove, RuleNotFound } from "../src/core/rules";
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

describe("changing a rule", () => {
  async function approvedRule() {
    const rule = await createRule(db, {
      area: "Rules",
      sentence: "Only a person approves a Rule.",
      examples: ["Given a pending Rule, when the agent lists tools, then none approves."],
      reason: "Approval is the PO's decision.",
    });
    return approveRule(db, rule.id, "Beto");
  }

  it("creates a pending version and keeps the approved one in effect", async () => {
    const rule = await approvedRule();

    const changed = await changeRule(db, rule.id, { sentence: "Only a person approves a Rule, in the web app." });

    expect(changed.status).toBe("pending");
    expect(changed.approved).toEqual(rule.approved);
    expect(changed.pending).toMatchObject({
      number: 2,
      sentence: "Only a person approves a Rule, in the web app.",
      examples: ["Given a pending Rule, when the agent lists tools, then none approves."],
      reason: "Approval is the PO's decision.",
      approvedAt: null,
    });
  });

  it("keeps omitted fields, and clears examples or reason when given empty", async () => {
    const rule = await approvedRule();
    const changed = await changeRule(db, rule.id, { examples: [], reason: " " });
    expect(changed.pending).toMatchObject({ sentence: "Only a person approves a Rule.", examples: [], reason: null });
  });

  it("replaces the pending version instead of queueing another", async () => {
    const rule = await approvedRule();
    await changeRule(db, rule.id, { sentence: "First change." });
    const second = await changeRule(db, rule.id, { sentence: "Second change." });
    expect(second.pending).toMatchObject({ number: 2, sentence: "Second change." });
    expect((await approveRule(db, rule.id, "Beto")).approved).toMatchObject({ number: 2, sentence: "Second change." });
  });

  it("changes a never-approved Rule's pending first version", async () => {
    const rule = await createRule(db, { area: "A", sentence: "Draft." });
    expect((await changeRule(db, rule.id, { sentence: "Better draft." })).pending).toMatchObject({ number: 1, sentence: "Better draft." });
  });

  it("rejects blank text, a change that matches the approved version, and unknown ids", async () => {
    const rule = await approvedRule();
    await expect(changeRule(db, rule.id, { sentence: " " })).rejects.toBeInstanceOf(InvalidRule);
    await expect(changeRule(db, rule.id, { examples: [""] })).rejects.toBeInstanceOf(InvalidRule);
    await expect(changeRule(db, rule.id, {})).rejects.toThrow(`matches the approved version of ${rule.id}`);
    await expect(changeRule(db, "RULE-999", { sentence: "X." })).rejects.toBeInstanceOf(RuleNotFound);
    expect(await getRule(db, rule.id)).toEqual(rule);
  });

  it("lists approved versions with the Delta from the one before", async () => {
    const rule = await approvedRule();
    await changeRule(db, rule.id, { sentence: "New wording.", examples: ["Given X, when Y, then Z."] });
    await approveRule(db, rule.id, "Beto");

    const history = await approvedHistory(db, rule.id);

    expect(history.map((h) => h.version.number)).toEqual([2, 1]);
    expect(history[0]!.delta).toEqual({
      sentence: { from: "Only a person approves a Rule.", to: "New wording." },
      examples: { removed: ["Given a pending Rule, when the agent lists tools, then none approves."], added: ["Given X, when Y, then Z."] },
      reason: null,
    });
    expect(history[1]!.delta).toBeNull();
  });
});

describe("delta", () => {
  const v = (sentence: string, examples: string[], reason: string | null) =>
    ({ number: 1, sentence, examples, reason, approvedAt: null, approvedBy: null });

  it("is empty between equal versions and reports each changed field", () => {
    expect(delta(v("S.", ["a"], null), v("S.", ["a"], null))).toEqual({ sentence: null, examples: { removed: [], added: [] }, reason: null });
    expect(delta(v("S.", ["a", "b"], "R."), v("T.", ["b", "c"], null))).toEqual({
      sentence: { from: "S.", to: "T." },
      examples: { removed: ["a"], added: ["c"] },
      reason: { from: "R.", to: null },
    });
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
