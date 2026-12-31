import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SpaceDb } from "../src/core/texts";
import { sql } from "drizzle-orm";
import { approveRule, getRule, historyOf, listOpenQuestions, listRules, load, type Rule } from "../src/core/rules";
import { listUntakenDeltas } from "../src/core/deltas";
import { registerProduct } from "../src/core/products";
import { connect, send } from "./ci";
import { approvePending, withTestDb } from "./db";
import { answerQuestion, archiveRules, askQuestion, changeRule, createRule, moveRule, setPriority, setRefinement, withdrawPending, releaseDelta, takeDelta } from "./core";

let db: SpaceDb;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await withTestDb());
});
afterEach(async () => {
  await close();
});

const by = "BetoFrega";

async function approvedRule(): Promise<Rule> {
  return approvePending(db, (await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Refunds take 5 days.", reason: "Banks need it." })).id);
}
async function ruleWithPendingChange(): Promise<Rule> {
  return changeRule(db, (await approvedRule()).id, { sentence: "Refunds take 2 days.", changeReason: "Customers asked for faster refunds" });
}

describe("the reason for a change (RULARK-012 v1)", () => {
  it("is required on an approved Rule, and nothing is created without it", async () => {
    const rule = await approvedRule();
    for (const changeReason of [undefined, " "]) {
      await expect(changeRule(db, rule.id, { sentence: "New.", changeReason })).rejects.toThrow("the reason for the change must not be blank");
    }
    expect((await getRule(db, rule.id)).pending).toBeNull();
  });

  it("is part of what the PO reviews", async () => {
    const { id, pending } = await ruleWithPendingChange();
    await changeRule(db, id, { changeReason: "Another reason" });
    await expect(approveRule(db, id, { by, reviewed: pending! })).rejects.toThrow("changed after it was reviewed");
  });
});

describe("withdrawing (RULARK-002 v1)", () => {
  it("needs a reason and keeps it in the history with the login", async () => {
    const { id } = await ruleWithPendingChange();
    await expect(withdrawPending(db, id, { by, reason: " " })).rejects.toThrow("reason must not be blank");

    await withdrawPending(db, id, { by, reason: "We will not limit refunds this quarter" });
    const record = await load(db, id);
    const { rule } = record;
    const history = historyOf(record);
    expect(rule).toMatchObject({ pending: null, approved: { number: 1 } });
    expect(history[0]!.version).toMatchObject({ number: 2, withdrawnBy: by, withdrawnReason: "We will not limit refunds this quarter" });
  });
});

describe("questions on a version", () => {
  it("keep the version's status, and a questioned pending version can be approved (RULARK-013 v1)", async () => {
    const { id } = await ruleWithPendingChange();
    const asked = await askQuestion(db, id, { version: 2, by, reason: "Does this cover partial refunds?" });
    expect(asked).toMatchObject({ status: "pending", pending: { number: 2, questions: [{ reason: "Does this cover partial refunds?", askedBy: by, answer: null }] } });
    expect((await approvePending(db, id)).approved).toMatchObject({ number: 2, questions: [{ askedBy: by }] });
  });

  it("add up on the approved version, once each (RULARK-013 v1)", async () => {
    const { id } = await approvedRule();
    await askQuestion(db, id, { version: 1, by, reason: "First?" });
    await askQuestion(db, id, { version: 1, by, reason: "What about gift cards?" });
    const repeated = await askQuestion(db, id, { version: 1, by, reason: "What about gift cards?" });
    expect(repeated).toMatchObject({ status: "approved", approved: { number: 1 } });
    expect(repeated.approved!.questions.map((q) => q.reason)).toEqual(["First?", "What about gift cards?"]);
  });

  it("need a text and a version that is pending or in effect", async () => {
    const { id } = await ruleWithPendingChange();
    await expect(askQuestion(db, id, { version: 2, by, reason: "" })).rejects.toThrow("reason must not be blank");
    await expect(askQuestion(db, id, { version: 3, by, reason: "Why?" })).rejects.toThrow(`v3 of ${id} is neither pending nor in effect. ${id} has approved v1 and pending v2.`);
  });

  it("are answered once, with the answer and the login (RULARK-015 v1)", async () => {
    const { id } = await approvedRule();
    const question = (await askQuestion(db, id, { version: 1, by: "someone", reason: "What about gift cards?" })).approved!.questions[0]!.id;
    await expect(answerQuestion(db, id, { question, by, answer: " " })).rejects.toThrow("answer must not be blank");

    const answered = await answerQuestion(db, id, { question, by, answer: "Gift cards are not refunded" });
    expect(answered.approved!.questions).toEqual([expect.objectContaining({ askedBy: "someone", answer: "Gift cards are not refunded", answeredBy: by, answeredAt: expect.any(Date) })]);
    await expect(answerQuestion(db, id, { question, by, answer: "Other" })).rejects.toThrow(`${by} already answered this question`);

    const other = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Other." });
    await expect(answerQuestion(db, other.id, { question, by, answer: "Other" })).rejects.toThrow(`${other.id} has no question ${question}`);
  });

  it("are listed while open, for the active Rules of the product, on the versions pending or in effect (RULARK-100 v1)", async () => {
    await registerProduct(db, { name: "Mail", prefix: "MAIL" });
    const rule = async (sentence: string, product = "SHOP") => (await createRule(db, { product, area: "Checkout", sentence })).id;
    const ask = (id: string, version: number, reason: string) => askQuestion(db, id, { version, by: "Ana", reason });

    const changed = await rule("Refunds take 5 days.");
    await approvePending(db, changed);
    await ask(changed, 1, "In effect?");
    await changeRule(db, changed, { sentence: "Refunds take 2 days.", changeReason: "Faster" });
    await ask(changed, 2, "Replaced?");
    await changeRule(db, changed, { sentence: "Refunds take 1 day.", changeReason: "Faster" });
    await ask(changed, 3, "Pending?");

    const answered = await ask(await rule("Gift cards expire."), 1, "Answered?");
    await answerQuestion(db, answered.id, { question: answered.pending!.questions[0]!.id, by, answer: "Yes" });
    for (const kind of ["put_in_icebox", "archive"] as const) {
      const id = await rule(`Set aside by ${kind}.`);
      await ask(id, 1, "Set aside?");
      await moveRule(db, id, kind, { by, reason: "Later" });
    }
    await ask(await rule("Mail goes out.", "MAIL"), 1, "Of another product?");

    const open = { ruleId: changed, area: "Checkout", id: expect.any(Number), askedBy: "Ana", askedVia: "web", askedAt: expect.any(Date) };
    expect(await listOpenQuestions(db, "SHOP")).toEqual([
      { ...open, version: 3, reason: "Pending?" },
      { ...open, version: 1, reason: "In effect?" },
    ]);
  });

  it("stay on their version when a new one is approved (RULARK-015 v1)", async () => {
    const { id } = await approvedRule();
    await askQuestion(db, id, { version: 1, by, reason: "What about gift cards?" });
    await changeRule(db, id, { sentence: "New.", changeReason: "Because." });
    await approvePending(db, id);
    const record = await load(db, id);
    const { rule } = record;
    const history = historyOf(record);
    expect(rule.approved).toMatchObject({ number: 2, questions: [] });
    expect(history[1]!.version).toMatchObject({ number: 1, questions: [{ reason: "What about gift cards?" }] });
  });

  it("keep the pending version in the history when the Rule changes (RULARK-014 v1)", async () => {
    const { id } = await ruleWithPendingChange();
    await askQuestion(db, id, { version: 2, by, reason: "Does this cover partial refunds?" });
    await expect(changeRule(db, id, { changeReason: "Same text." })).rejects.toThrow("To keep its wording, answer its question instead");

    const changed = await changeRule(db, id, { sentence: "Refunds, partial ones included, take 2 days.", changeReason: "Answer: partial refunds included" });
    expect(changed).toMatchObject({ approved: { number: 1 }, pending: { number: 3, questions: [] } });
    const history = historyOf(await load(db, id));
    expect(history.map((h) => [h.version.number, h.version.replacedAt !== null])).toEqual([
      [2, true],
      [1, false],
    ]);
    expect(history[0]!.version.questions).toHaveLength(1);
    // A replaced sentence no longer counts as the Rule's own, and the database keeps the version as it was.
    await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Refunds take 2 days." });
    await expect(db.execute(sql`update rule_versions set sentence = 'Changed.' where replaced_at is not null`)).rejects.toMatchObject({
      cause: expect.objectContaining({ message: expect.stringMatching(/cannot be changed/) }),
    });
  });
});

it("repeating an action with the same text, as a double click does, changes nothing", async () => {
  const { id } = await ruleWithPendingChange();
  const withdrawn = await withdrawPending(db, id, { by, reason: "No" });
  expect(await withdrawPending(db, id, { by, reason: "No" })).toEqual(withdrawn);
  await expect(withdrawPending(db, id, { by, reason: "Other" })).rejects.toThrow("has no pending change to withdraw");

  const question = (await askQuestion(db, id, { version: 1, by, reason: "Why?" })).approved!.questions[0]!.id;
  const answered = await answerQuestion(db, id, { question, by, answer: "Because" });
  expect(await answerQuestion(db, id, { question, by, answer: "Because" })).toEqual(answered);

  const draft = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Draft." });
  const archived = await moveRule(db, draft.id, "archive", { by, reason: "No" });
  expect(await moveRule(db, draft.id, "archive", { by, reason: "No" })).toEqual(archived);
});

describe("the icebox and the archive (RULARK-016 v3, RULARK-017 v2, RULARK-018 v1, RULARK-019 v1)", () => {
  it.each([
    { away: "archive", back: "unarchive", place: "archived" },
    { away: "put_in_icebox", back: "take_out_of_icebox", place: "icebox" },
  ] as const)("$away takes a draft off the active Rules and $back brings the same version and questions back", async ({ away, back, place }) => {
    const { id } = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Gift cards expire." });
    const before = await askQuestion(db, id, { version: 1, by, reason: "After how long?" });
    await expect(moveRule(db, id, away, { by, reason: " " })).rejects.toThrow("reason must not be blank");

    await moveRule(db, id, away, { by, reason: "Not now" });
    expect(await listRules(db, { product: "SHOP" })).toEqual([]);
    expect(await listRules(db, { product: "SHOP", place })).toEqual([expect.objectContaining({ id, place, lastMove: expect.objectContaining({ reason: "Not now", movedBy: by }) })]);
    expect(await listUntakenDeltas(db, "SHOP")).toEqual([]);

    const returned = await moveRule(db, id, back, { by, reason: "Needed again" });
    expect(returned).toMatchObject({ place: "active", status: "pending", pending: before.pending });
    expect(returned.moves.map((m) => [m.to, m.reason, m.movedBy])).toEqual([
      [place, "Not now", by],
      ["active", "Needed again", by],
    ]);
  });

  it.each([
    { away: "archive", message: "is archived. Unarchive it first." },
    { away: "put_in_icebox", message: "is in the icebox. Take it out of the icebox first." },
  ] as const)("after $away, changes, questions, answers, approvals, priorities and refinement marks are refused (RULARK-096 v1, RULARK-126 v1)", async ({ away, message }) => {
    const { id } = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Gift cards expire." });
    const question = (await askQuestion(db, id, { version: 1, by, reason: "When?" })).pending!.questions[0]!.id;
    await moveRule(db, id, away, { by, reason: "Not now" });
    await expect(changeRule(db, id, { sentence: "New." })).rejects.toThrow(message);
    await expect(askQuestion(db, id, { version: 1, by, reason: "Why?" })).rejects.toThrow(message);
    await expect(answerQuestion(db, id, { question, by, answer: "Never" })).rejects.toThrow(message);
    await expect(approvePending(db, id)).rejects.toThrow(message);
    await expect(setPriority(db, id, "high")).rejects.toThrow(message);
    await expect(setRefinement(db, id, true)).rejects.toThrow(message);
    expect(await getRule(db, id)).toMatchObject({ priority: "normal", refinement: null });
  });

  it("shows no mark for refinement on a Rule that was set aside while it still stored one", async () => {
    const { id } = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Gift cards expire." });
    await moveRule(db, id, "archive", { by, reason: "Not wanted" });
    await db.execute(sql`update rules set refinement_by = 'Ana'`);
    expect(await getRule(db, id)).toMatchObject({ refinement: null });
    expect(await listRules(db, { product: "SHOP", place: "archived", markedForRefinement: true })).toEqual([]);
    expect(await moveRule(db, id, "unarchive", { by, reason: "Wanted" })).toMatchObject({ refinement: null });
  });

  it("keeps who marked a Rule when another person marks it again (RULARK-102 v2)", async () => {
    const { id } = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Gift cards expire." });
    await setRefinement(db, id, true, "Ana");
    expect(await setRefinement(db, id, true, "Bruno")).toMatchObject({ refinement: { by: "Ana" } });
  });

  it("moves a Rule from the icebox to the archive, but not the other way", async () => {
    const { id } = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Gift cards expire." });
    await moveRule(db, id, "put_in_icebox", { by, reason: "Not now" });
    expect(await moveRule(db, id, "archive", { by, reason: "Not wanted" })).toMatchObject({ place: "archived" });
    await expect(moveRule(db, id, "put_in_icebox", { by, reason: "Maybe" })).rejects.toThrow(`${id} is archived, not among the active Rules`);
    await expect(moveRule(db, id, "take_out_of_icebox", { by, reason: "Maybe" })).rejects.toThrow(`${id} is archived, not in the icebox`);
  });

  it("keeps a Rule with an approved version out of the icebox, and points to withdrawing its pending change", async () => {
    const { id } = await ruleWithPendingChange();
    await expect(moveRule(db, id, "put_in_icebox", { by, reason: "Not now" })).rejects.toThrow("only never-approved Rules can be put in the icebox. Withdraw its pending v2 instead.");
  });

  it("archives an approved Rule nobody built, without a Delta to take, and brings it back as it was", async () => {
    const before = await ruleWithPendingChange();
    const { id } = before;
    const deltas = await listUntakenDeltas(db, "SHOP");
    expect(deltas).toMatchObject([{ ruleId: id, toVersion: 1 }]);

    await moveRule(db, id, "archive", { by, reason: "We gave up" });
    expect(await listRules(db, { product: "SHOP" })).toEqual([]);
    expect(await listRules(db, { product: "SHOP", place: "archived" })).toMatchObject([{ id, lastMove: { reason: "We gave up", movedBy: by } }]);
    expect(await listUntakenDeltas(db, "SHOP")).toEqual([]);
    await expect(takeDelta(db, id, { version: 1, by })).rejects.toThrow(`${id} is archived. Unarchive it first.`);

    const back = await moveRule(db, id, "unarchive", { by, reason: "We want it" });
    expect(back).toMatchObject({ place: "active", approved: before.approved, pending: before.pending });
    expect(await listUntakenDeltas(db, "SHOP")).toEqual(deltas);
  });

  it("refuses to archive a Rule someone is building, until they release its Delta", async () => {
    const { id } = await approvedRule();
    await takeDelta(db, id, { version: 1, by: "ana" });
    await expect(moveRule(db, id, "archive", { by, reason: "We gave up" })).rejects.toThrow(`ana took the Delta of ${id} up to v1.`);
    await releaseDelta(db, id, { version: 1, by, reason: "Not wanted" });
    expect(await moveRule(db, id, "archive", { by, reason: "We gave up" })).toMatchObject({ place: "archived" });
  });

  it("refuses to archive a Rule with a Merged version", async () => {
    const { id } = await approvedRule();
    await connect(db);
    await send(
      db,
      { pullRequests: [{ number: 12, mergedAt: "2026-12-20T10:00:00Z", description: `Implements ${id} v1` }] },
    );
    await expect(moveRule(db, id, "archive", { by, reason: "We gave up" })).rejects.toThrow(`${id} is already built: v1 is Merged.`);
  });

  it("refuses a new Rule with the sentence of one set aside, and says how to bring that one back", async () => {
    const { id } = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Gift cards expire." });
    await moveRule(db, id, "archive", { by, reason: "Not wanted" });
    await expect(createRule(db, { product: "SHOP", area: "Checkout", sentence: "Gift cards expire." })).rejects.toThrow(`${id} in Area Checkout already has this sentence. It is archived: unarchive it`);
  });
});

describe("archiving several Rules at once (RULARK-078 v1)", () => {
  it("archives them all with one reason, and repeating it changes nothing", async () => {
    const approved = await approvedRule();
    const draft = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Gift cards expire." });
    await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Totals include tax." });
    const input = { by, reason: "We gave up" };
    expect(await archiveRules(db, [draft.id, approved.id, draft.id], input)).toEqual([approved.id, draft.id]);
    await archiveRules(db, [draft.id, approved.id], input);
    for (const { id } of [approved, draft]) expect((await getRule(db, id)).moves).toMatchObject([{ to: "archived", reason: "We gave up", movedBy: by }]);
    expect(await listRules(db, { product: "SHOP" })).toMatchObject([{ sentence: "Totals include tax." }]);
  });

  it("archives none when any cannot be, and names each one with the reason", async () => {
    const taken = await approvedRule();
    await takeDelta(db, taken.id, { version: 1, by: "ana" });
    const draft = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Gift cards expire." });
    const gone = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Totals include tax." });
    await moveRule(db, gone.id, "archive", { by, reason: "Duplicate" });

    const refused = archiveRules(db, [taken.id, draft.id, gone.id, "SHOP-99999", "R1"], { by, reason: "We gave up" });
    await expect(refused).rejects.toThrow(/^R1 is not a Rule id\. .* SHOP-99999 does not exist\. ana took the Delta of (SHOP-\d+) up to v1\. .* (?!\1)SHOP-\d+ is archived, not among the active Rules or in the icebox\.$/);
    await expect(archiveRules(db, [taken.id, draft.id], { by, reason: " " })).rejects.toThrow(/^reason must not be blank\. ana took the Delta of /);
    await expect(archiveRules(db, [draft.id], { by, reason: " " })).rejects.toThrow(/^reason must not be blank\.$/);
    expect(await listRules(db, { product: "SHOP" })).toMatchObject([{ id: taken.id }, { id: draft.id }]);
    await expect(archiveRules(db, [], { by, reason: "We gave up" })).rejects.toThrow("Name at least one Rule to archive.");
  });
});
