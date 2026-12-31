import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SpaceDb } from "../src/core/texts";
import { sql } from "drizzle-orm";
import type pg from "pg";
import { approveRule, delta, getRule, historyOf, InvalidRule, listAreas, listRules, load, NothingToApprove, PendingChanged, RuleNotFound } from "../src/core/rules";
import { approvePending, connectInFirstSpace, spaceDb, withTestDb } from "./db";
import { changeRule, createRule, withdrawPending } from "./core";

let db: SpaceDb;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await withTestDb());
});
afterEach(async () => {
  await close();
});

describe("creating a rule", () => {
  it("returns its id and a pending first version", async () => {
    const rule = await createRule(db, {
      product: "SHOP",
      area: "Rules",
      sentence: "An approved rule version never changes.",
      examples: ["Given SHOP-001 approved at v1, when someone edits it, then v1 stays the same."],
      reason: "Readers must be able to trust what was approved.",
    });

    expect(rule.id).toMatch(/^SHOP-\d{3,}$/);
    expect(rule.status).toBe("pending");
    expect(rule.approved).toBeNull();
    expect(rule.pending).toMatchObject({
      number: 1,
      sentence: "An approved rule version never changes.",
      examples: ["Given SHOP-001 approved at v1, when someone edits it, then v1 stays the same."],
      reason: "Readers must be able to trust what was approved.",
    });
  });

  it("gives each rule its own id", async () => {
    const first = await createRule(db, { product: "SHOP", area: "A", sentence: "One." });
    const second = await createRule(db, { product: "SHOP", area: "A", sentence: "Two." });
    expect(second.id).not.toBe(first.id);
  });

  it.each([
    [{ product: "SHOP", area: " ", sentence: "Something." }],
    [{ product: "SHOP", area: "A", sentence: "  " }],
    [{ product: "SHOP", area: "A", sentence: "Something.", examples: [""] }],
  ])("rejects blank fields %#", async (input) => {
    await expect(createRule(db, input)).rejects.toBeInstanceOf(InvalidRule);
  });
});

describe("creating a rule twice", () => {
  it("returns the same Rule when the idempotency key repeats with the same content", async () => {
    const input = { product: "SHOP", area: "Rules", sentence: "Ids are never reused.", idempotencyKey: "k-1" };
    const first = await createRule(db, input);
    expect(await createRule(db, input)).toEqual(first);
    expect(await listRules(db, { product: "SHOP" })).toHaveLength(1);
  });

  it("refuses a repeated idempotency key with different content", async () => {
    const first = await createRule(db, { product: "SHOP", area: "Rules", sentence: "One.", idempotencyKey: "k-1" });
    await expect(createRule(db, { product: "SHOP", area: "Rules", sentence: "Two.", idempotencyKey: "k-1" })).rejects.toThrow(
      `The idempotency key k-1 already created ${first.id}, in another product or Area or with different content`,
    );
  });

  it("refuses a sentence that another Rule in the same Area already has, and names that Rule", async () => {
    const first = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Ids are never reused." });
    await expect(createRule(db, { product: "SHOP", area: "Rules", sentence: " Ids are never reused. " })).rejects.toThrow(
      `${first.id} in Area Rules already has this sentence`,
    );
    await expect(createRule(db, { product: "SHOP", area: "Other", sentence: "Ids are never reused." })).resolves.toMatchObject({ area: "Other" });
  });

  it("compares with the pending sentence too", async () => {
    const first = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Old." });
    await approvePending(db, first.id);
    await changeRule(db, first.id, { changeReason: "Because.", sentence: "New." });
    await expect(createRule(db, { product: "SHOP", area: "Rules", sentence: "New." })).rejects.toThrow(`${first.id} in Area Rules already has this sentence`);
    await expect(createRule(db, { product: "SHOP", area: "Rules", sentence: "Old." })).rejects.toThrow(`${first.id} in Area Rules already has this sentence`);

    await approvePending(db, first.id);
    await expect(createRule(db, { product: "SHOP", area: "Rules", sentence: "Old." })).resolves.toMatchObject({ status: "pending" });
  });

  it("refuses a sentence in effect on one Rule while another Rule in the Area has more versions", async () => {
    const first = await createRule(db, { product: "SHOP", area: "Rules", sentence: "First." });
    await approvePending(db, first.id);
    const second = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Second v1." });
    await approvePending(db, second.id);
    await changeRule(db, second.id, { changeReason: "Because.", sentence: "Second v2." });
    await approvePending(db, second.id);

    await expect(createRule(db, { product: "SHOP", area: "Rules", sentence: "First." })).rejects.toThrow(`${first.id} in Area Rules already has this sentence`);
  });

  it("refuses a change that would give a Rule another Rule's sentence in the same Area", async () => {
    const first = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Taken." });
    const second = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Free." });
    await expect(changeRule(db, second.id, { changeReason: "Because.", sentence: "Taken." })).rejects.toThrow(`${first.id} in Area Rules already has this sentence`);
    await expect(changeRule(db, first.id, { changeReason: "Because.", examples: ["Given X, when Y, then Z."] })).resolves.toMatchObject({ id: first.id });
  });

  describe("at the same moment", () => {
    let other: pg.Client;
    beforeEach(async () => {
      other = await connectInFirstSpace();
    });
    afterEach(async () => {
      await other.end();
    });

    it("creates one Rule from two identical calls, and the other call names it", async () => {
      const [a, b] = await Promise.allSettled([
        createRule(db, { product: "SHOP", area: "Rules", sentence: "Twice at once." }),
        createRule(spaceDb(other), { product: "SHOP", area: "Rules", sentence: "Twice at once." }),
      ]);
      const created = [a, b].find((r) => r.status === "fulfilled")!.value;
      const refused = [a, b].find((r) => r.status === "rejected")!.reason as Error;
      expect(refused).toBeInstanceOf(InvalidRule);
      expect(refused.message).toContain(`${created.id} in Area Rules already has this sentence`);
      expect(await listRules(db, { product: "SHOP" })).toHaveLength(1);
    });

    it("returns the same Rule to two calls with the same key", async () => {
      const input = { product: "SHOP", area: "Rules", sentence: "Keyed at once.", idempotencyKey: "same" };
      const [a, b] = await Promise.all([createRule(db, input), createRule(spaceDb(other), input)]);
      expect(b.id).toBe(a.id);
    });

    it("refuses the second of two calls with the same key in different Areas", async () => {
      const results = await Promise.allSettled([
        createRule(db, { product: "SHOP", area: "A", sentence: "Keyed.", idempotencyKey: "same" }),
        createRule(spaceDb(other), { product: "SHOP", area: "B", sentence: "Keyed.", idempotencyKey: "same" }),
      ]);
      const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(refused.reason).toBeInstanceOf(InvalidRule);
      expect(await listRules(db, { product: "SHOP" })).toHaveLength(1);
    });
  });
});

describe("reading rules", () => {
  it("reads a rule back by id, case-insensitively", async () => {
    const created = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Totals include tax." });
    expect(await getRule(db, created.id)).toEqual(created);
    expect(await getRule(db, created.id.toLowerCase())).toEqual(created);
  });

  it("reports an unknown id as not found, even past the database's integer range", async () => {
    await expect(getRule(db, "SHOP-999999")).rejects.toBeInstanceOf(RuleNotFound);
    await expect(getRule(db, "SHOP-99999999999")).rejects.toBeInstanceOf(RuleNotFound);
  });

  it("rejects a malformed id", async () => {
    await expect(getRule(db, "nope")).rejects.toBeInstanceOf(InvalidRule);
  });

  it("lists areas and rules, optionally by area", async () => {
    await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Totals include tax." });
    await createRule(db, { product: "SHOP", area: "Rules", sentence: "Ids are never reused." });

    expect(await listAreas(db, "SHOP")).toEqual(["Checkout", "Rules"]);
    const all = await listRules(db, { product: "SHOP" });
    expect(all.map((r) => r.sentence)).toEqual(["Totals include tax.", "Ids are never reused."]);
    const checkout = await listRules(db, { product: "SHOP", area: "Checkout" });
    expect(checkout).toEqual([
      { id: all[0]!.id, area: "Checkout", sentence: "Totals include tax.", status: "pending", place: "active", priority: "normal", markedForRefinement: false, foundInCode: null, lastMove: null, marks: { merged: null, deployed: null, tested: null } },
    ]);
  });
});

describe("approving a rule", () => {
  it("approves the pending version and records who and when (RULARK-004 v1)", async () => {
    const rule = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Only a person approves a Rule." });
    const before = Date.now();

    const approved = await approvePending(db, rule.id, "Beto");

    expect(approved).toMatchObject({ id: rule.id, status: "approved", pending: null });
    expect(approved.approved).toMatchObject({ number: 1, sentence: "Only a person approves a Rule.", approvedBy: "Beto" });
    expect(approved.approved!.approvedAt!.getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(await getRule(db, rule.id)).toEqual(approved);
  });

  it("changes nothing and says so when there is no pending version", async () => {
    const rule = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Once." });
    const approved = await approvePending(db, rule.id, "Beto");

    const second = approvePending(db, rule.id, "Someone else");
    await expect(second).rejects.toBeInstanceOf(NothingToApprove);
    await expect(second).rejects.toThrow(`${rule.id} has no pending version to approve`);
    expect(await getRule(db, rule.id)).toEqual(approved);
  });

  it("reports an unknown id as not found and needs an approver", async () => {
    await expect(approvePending(db, "SHOP-999", "Beto")).rejects.toBeInstanceOf(RuleNotFound);
    const rule = await createRule(db, { product: "SHOP", area: "A", sentence: "Something." });
    await expect(approvePending(db, rule.id, " ")).rejects.toBeInstanceOf(InvalidRule);
  });
});

describe("changing a rule", () => {
  async function approvedRule() {
    const rule = await createRule(db, {
      product: "SHOP",
      area: "Rules",
      sentence: "Only a person approves a Rule.",
      examples: ["Given a pending Rule, when the agent lists tools, then none approves."],
      reason: "Approval is the PO's decision.",
    });
    return approvePending(db, rule.id, "Beto");
  }

  it("creates a pending version and keeps the approved one in effect", async () => {
    const rule = await approvedRule();

    const changed = await changeRule(db, rule.id, { changeReason: "Because.", sentence: "Only a person approves a Rule, in the web app." });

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

  it("keeps omitted fields, clears examples with an empty list and the reason with null (RULARK-001 v1)", async () => {
    const rule = await approvedRule();
    const changed = await changeRule(db, rule.id, { changeReason: "Because.", examples: [], reason: null });
    expect(changed.pending).toMatchObject({ sentence: "Only a person approves a Rule.", examples: [], reason: null });
  });

  it("refuses a blank reason, so clearing it takes null (RULARK-001 v1)", async () => {
    const rule = await approvedRule();
    await expect(changeRule(db, rule.id, { changeReason: "Because.", reason: " " })).rejects.toThrow("reason must not be blank; pass null to remove it");
    await expect(createRule(db, { product: "SHOP", area: "A", sentence: "S.", reason: "" })).rejects.toThrow("reason must not be blank");
  });

  it("replaces the pending version instead of queueing another", async () => {
    const rule = await approvedRule();
    await changeRule(db, rule.id, { changeReason: "Because.", sentence: "First change." });
    const second = await changeRule(db, rule.id, { changeReason: "Because.", sentence: "Second change." });
    expect(second.pending).toMatchObject({ number: 2, sentence: "Second change." });
    expect((await approvePending(db, rule.id, "Beto")).approved).toMatchObject({ number: 2, sentence: "Second change." });
  });

  it("changes a never-approved Rule's pending first version", async () => {
    const rule = await createRule(db, { product: "SHOP", area: "A", sentence: "Draft." });
    expect((await changeRule(db, rule.id, { sentence: "Better draft." })).pending).toMatchObject({ number: 1, sentence: "Better draft." });
  });

  it("accepts reordered examples as a change", async () => {
    const rule = await createRule(db, { product: "SHOP", area: "A", sentence: "S.", examples: ["a", "b"] });
    await approvePending(db, rule.id);
    expect((await changeRule(db, rule.id, { changeReason: "Because.", examples: ["b", "a"] })).pending).toMatchObject({ number: 2, examples: ["b", "a"] });
  });

  it("says the pending version stays when a change matches the approved one", async () => {
    const rule = await approvedRule();
    await changeRule(db, rule.id, { changeReason: "Because.", sentence: "Other." });
    await expect(changeRule(db, rule.id, { changeReason: "Because.", sentence: "Only a person approves a Rule." })).rejects.toThrow(
      `The pending v2 stays until a person approves it in the Rulark web app`,
    );
  });

  it("lists the approved sentence for a Rule with a pending change", async () => {
    const rule = await approvedRule();
    await changeRule(db, rule.id, { changeReason: "Because.", sentence: "Not yet in effect." });
    expect(await listRules(db, { product: "SHOP" })).toEqual([{ id: rule.id, area: "Rules", sentence: "Only a person approves a Rule.", status: "pending", place: "active", priority: "normal", markedForRefinement: false, foundInCode: null, lastMove: null, marks: { merged: null, deployed: null, tested: null } }]);
  });

  it("refuses to approve a pending version that changed after it was reviewed", async () => {
    const rule = await approvedRule();
    const reviewed = (await changeRule(db, rule.id, { changeReason: "Because.", sentence: "Reviewed." })).pending!;
    await changeRule(db, rule.id, { changeReason: "Because.", sentence: "Replaced later." });

    await expect(approveRule(db, rule.id, { by: "Beto", reviewed })).rejects.toBeInstanceOf(PendingChanged);
    expect((await getRule(db, rule.id)).pending).toMatchObject({ sentence: "Replaced later.", approvedAt: null });
  });

  it("runs a change and an approval of the same Rule one at a time", async () => {
    const rule = await approvedRule();
    const reviewed = (await changeRule(db, rule.id, { changeReason: "Because.", sentence: "P1." })).pending!;
    const other = await connectInFirstSpace();
    try {
      // Whichever runs second sees the first one's result: either P1 is approved and P2 becomes a new
      // pending version, or P2 replaces P1 and the approval of P1 is refused. P2 is never lost.
      const [change, approval] = await Promise.allSettled([
        changeRule(spaceDb(other), rule.id, { changeReason: "Because.", sentence: "P2." }),
        approveRule(db, rule.id, { by: "Beto", reviewed }),
      ]);
      expect(change.status).toBe("fulfilled");
      const after = await getRule(db, rule.id);
      expect(after.pending).toMatchObject({ sentence: "P2." });
      if (approval.status === "fulfilled") expect(after.approved).toMatchObject({ number: 2, sentence: "P1." });
      else expect(approval.reason).toBeInstanceOf(PendingChanged);
    } finally {
      await other.end();
    }
  });

  it("rejects blank text, a change that matches the approved version, and unknown ids", async () => {
    const rule = await approvedRule();
    await expect(changeRule(db, rule.id, { changeReason: "Because.", sentence: " " })).rejects.toBeInstanceOf(InvalidRule);
    await expect(changeRule(db, rule.id, { changeReason: "Because.", examples: [""] })).rejects.toBeInstanceOf(InvalidRule);
    await expect(changeRule(db, rule.id, { changeReason: "Because." })).rejects.toThrow(`matches the approved version of ${rule.id}`);
    await expect(changeRule(db, "SHOP-999", { sentence: "X." })).rejects.toBeInstanceOf(RuleNotFound);
    expect(await getRule(db, rule.id)).toEqual(rule);
  });

  it("lists approved versions with the Delta from the one before", async () => {
    const rule = await approvedRule();
    await changeRule(db, rule.id, { changeReason: "Because.", sentence: "New wording.", examples: ["Given X, when Y, then Z."] });
    await approvePending(db, rule.id, "Beto");

    const history = historyOf(await load(db, rule.id));

    expect(history.map((h) => [h.version.number, h.comparedWith])).toEqual([[2, 1], [1, null]]);
    expect(history[0]!.delta).toEqual({
      sentence: { from: "Only a person approves a Rule.", to: "New wording." },
      examples: { from: ["Given a pending Rule, when the agent lists tools, then none approves."], to: ["Given X, when Y, then Z."] },
      reason: null,
    });
    expect(history[1]!.delta).toBeNull();
  });
});

describe("withdrawing a pending change", () => {
  async function ruleWithPendingChange() {
    const rule = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Approved wording.", reason: "Why." });
    await approvePending(db, rule.id);
    return changeRule(db, rule.id, { changeReason: "Because.", sentence: "Change nobody wants." });
  }

  it("leaves the approved version in effect with nothing pending", async () => {
    const rule = await ruleWithPendingChange();

    const after = await withdrawPending(db, rule.id, { by: "Beto", reason: "Not wanted." });

    expect(after).toMatchObject({ status: "approved", pending: null, approved: { number: 1, sentence: "Approved wording." } });
    expect(await listRules(db, { product: "SHOP" })).toEqual([{ id: rule.id, area: "Rules", sentence: "Approved wording.", status: "approved", place: "active", priority: "normal", markedForRefinement: false, foundInCode: null, lastMove: null, marks: { merged: null, deployed: null, tested: null } }]);
  });

  it("keeps the withdrawn version in the history, compared with the approved version it would have replaced", async () => {
    const rule = await ruleWithPendingChange();
    await withdrawPending(db, rule.id, { by: "Beto", reason: "Not wanted." });
    await changeRule(db, rule.id, { changeReason: "Because.", sentence: "Wanted change." });
    await approvePending(db, rule.id);

    const history = historyOf(await load(db, rule.id));

    expect(history.map((h) => [h.version.number, h.version.withdrawnAt !== null, h.comparedWith])).toEqual([
      [3, false, 1],
      [2, true, 1],
      [1, false, null],
    ]);
    expect(history[1]!.delta).toEqual({ sentence: { from: "Approved wording.", to: "Change nobody wants." }, examples: null, reason: null });
    expect(history[0]!.version).toMatchObject({ sentence: "Wanted change.", approvedBy: "Beto" });
  });

  it("lets a new change be replaced as usual, and frees the withdrawn sentence for other Rules", async () => {
    const rule = await ruleWithPendingChange();
    await withdrawPending(db, rule.id, { by: "Beto", reason: "Not wanted." });
    await changeRule(db, rule.id, { changeReason: "Because.", sentence: "First new change." });
    expect((await changeRule(db, rule.id, { changeReason: "Because.", sentence: "Second new change." })).pending).toMatchObject({ number: 3, sentence: "Second new change." });

    const other = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Change nobody wants." });
    expect(other.pending).toMatchObject({ sentence: "Change nobody wants." });
  });

  it("refuses when nothing is pending, on a Rule never approved, and on unknown ids", async () => {
    const rule = await ruleWithPendingChange();
    await withdrawPending(db, rule.id, { by: "Beto", reason: "Not wanted." });
    await expect(withdrawPending(db, rule.id, { by: "Beto", reason: "Again." })).rejects.toThrow(`${rule.id} has no pending change to withdraw`);

    const draft = await createRule(db, { product: "SHOP", area: "A", sentence: "Draft." });
    await expect(withdrawPending(db, draft.id, { by: "Beto", reason: "Not wanted." })).rejects.toThrow(`${draft.id} was never approved`);
    expect(await getRule(db, draft.id)).toEqual(draft);

    await expect(withdrawPending(db, "SHOP-999", { by: "Beto", reason: "Not wanted." })).rejects.toBeInstanceOf(RuleNotFound);
  });

  it("the database refuses to change a withdrawn version (fitness function)", async () => {
    const rule = await ruleWithPendingChange();
    await withdrawPending(db, rule.id, { by: "Beto", reason: "Not wanted." });
    await expect(db.execute(sql`update rule_versions set sentence = 'Changed.' where number = 2`)).rejects.toMatchObject({
      cause: expect.objectContaining({ message: expect.stringMatching(/cannot be changed/) }),
    });
  });

  it("runs a withdrawal and an approval of the same pending version one at a time", async () => {
    const rule = await ruleWithPendingChange();
    const other = await connectInFirstSpace();
    try {
      const [withdrawal, approval] = await Promise.allSettled([
        withdrawPending(spaceDb(other), rule.id, { by: "Beto", reason: "Not wanted." }),
        approveRule(db, rule.id, { by: "Beto", reviewed: rule.pending! }),
      ]);
      expect([withdrawal.status, approval.status].sort()).toEqual(["fulfilled", "rejected"]);
      // The loser sees the winner's result and gets a domain error, not a database one.
      const loser = withdrawal.status === "rejected" ? withdrawal.reason : (approval as PromiseRejectedResult).reason;
      expect(loser).toBeInstanceOf(withdrawal.status === "rejected" ? InvalidRule : NothingToApprove);
      const after = await getRule(db, rule.id);
      expect(after.pending).toBeNull();
      expect(after.approved!.number).toBe(approval.status === "fulfilled" ? 2 : 1);
    } finally {
      await other.end();
    }
  });
});

describe("delta", () => {
  const v = (sentence: string, examples: string[], reason: string | null) =>
    ({ number: 1, sentence, examples, reason, approvedAt: null, approvedBy: null, withdrawnAt: null });

  it("is empty between equal versions and reports each changed field, including a reorder of examples", () => {
    expect(delta(v("S.", ["a"], null), v("S.", ["a"], null))).toEqual({ sentence: null, examples: null, reason: null });
    expect(delta(v("S.", ["a", "b"], "R."), v("T.", ["b", "a"], null))).toEqual({
      sentence: { from: "S.", to: "T." },
      examples: { from: ["a", "b"], to: ["b", "a"] },
      reason: { from: "R.", to: null },
    });
  });
});

describe("approved versions (fitness function)", () => {
  it("the database refuses to change or delete an approved version", async () => {
    const rule = await createRule(db, { product: "SHOP", area: "A", sentence: "Original." });
    await approvePending(db, rule.id, "Beto");

    const refused = { cause: expect.objectContaining({ message: expect.stringMatching(/cannot be changed/) }) };
    await expect(db.execute(sql`update rule_versions set sentence = 'Changed.'`)).rejects.toMatchObject(refused);
    await expect(db.execute(sql`delete from rule_versions`)).rejects.toMatchObject(refused);
    expect((await getRule(db, rule.id)).approved?.sentence).toBe("Original.");
  });
});
