import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listUntakenDeltas, takeDelta } from "../src/core/deltas";
import { InvalidRule, removeFoundInCode, withdrawApproval } from "../src/core/rules";
import type { SpaceDb } from "../src/core/texts";
import { approvePending, withTestDb } from "./db";
import { changeRule, createRule } from "./core";
import { connect } from "./ci";

const commit = "a".repeat(40);
const address = `https://github.com/acme/shop/blob/${commit}/src/refunds.ts#L3-L9`;

let db: SpaceDb;
let close: () => Promise<void>;
beforeEach(async () => {
  ({ db, close } = await withTestDb());
});
afterEach(async () => {
  await close();
});

const found = () => createRule(db, { product: "SHOP", area: "Checkout", sentence: "Refunds take 5 days.", examples: ["A refund asked on Monday arrives by Friday."], foundInCode: address });
const toBuild = async () => (await listUntakenDeltas(db, "SHOP")).map((d) => [d.ruleId, d.fromVersion, d.toVersion]);

describe("a version an agent found in the code", () => {
  it("keeps the address and no mark, and has nothing to build once approved (RULARK-226, RULARK-230)", async () => {
    const rule = await found();
    expect(rule.pending!.foundInCode).toBe(address);

    const approved = await approvePending(db, rule.id);

    expect(approved.approved!.foundInCode).toBe(address);
    expect(await toBuild()).toEqual([]);
    await expect(takeDelta(db, rule.id, { version: 1, by: "Beto", via: "web" })).rejects.toThrow("nothing to build");
  });

  it("is normal work again once the sentence changes without saying where the code does it (RULARK-226, RULARK-230)", async () => {
    const rule = await found();
    await approvePending(db, rule.id);

    const changed = await changeRule(db, rule.id, { sentence: "Refunds take 2 days.", changeReason: "Faster." });
    expect(changed.pending!.foundInCode).toBeNull();
    await approvePending(db, rule.id);

    expect(await toBuild()).toEqual([[rule.id, 1, 2]]);
  });

  it("runs from the version found in the code when that is later than the last take (RULARK-005 v2)", async () => {
    const rule = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Refunds take 9 days." });
    await approvePending(db, rule.id);
    await takeDelta(db, rule.id, { version: 1, by: "Beto", via: "web" });
    await changeRule(db, rule.id, { sentence: "Refunds take 5 days.", changeReason: "As coded.", foundInCode: address });
    await approvePending(db, rule.id);
    await changeRule(db, rule.id, { sentence: "Refunds take 2 days.", changeReason: "Faster." });
    await approvePending(db, rule.id);

    expect(await toBuild()).toEqual([[rule.id, 2, 3]]);
  });

  it("stays when only the reason changes (RULARK-226)", async () => {
    const rule = await found();

    const changed = await changeRule(db, rule.id, { reason: "The bank's limit." });

    expect(changed.pending!.foundInCode).toBe(address);
  });

  it("can have what the agent said removed while pending, and then creates its Delta (RULARK-228)", async () => {
    const rule = await found();

    const removed = await removeFoundInCode(db, rule.id);

    expect(removed.pending).toMatchObject({ number: 1, sentence: "Refunds take 5 days.", foundInCode: null });
    await approvePending(db, rule.id);
    expect(await toBuild()).toEqual([[rule.id, null, 1]]);
  });

  it("waits as the next version without what the agent said, when its approval had been withdrawn (RULARK-228)", async () => {
    const rule = await found();
    await approvePending(db, rule.id);
    await withdrawApproval(db, rule.id, { version: 1, by: "Beto", via: "web", reason: "Not so." });

    const removed = await removeFoundInCode(db, rule.id);

    expect(removed.pending).toMatchObject({ number: 2, sentence: "Refunds take 5 days.", foundInCode: null });
  });

  it.each([
    ["a path that leaves the commit", `https://github.com/acme/shop/blob/${commit}/%2e%2e/%2e%2e/releases`],
    ["no commit", "https://github.com/acme/shop/blob/main/src/refunds.ts"],
    ["another repository", `https://github.com/acme/other/blob/${commit}/src/refunds.ts`],
  ])("is refused with %s (RULARK-226)", async (_, foundInCode) => {
    await connect(db, "SHOP", "Acme/Shop");

    await expect(createRule(db, { product: "SHOP", area: "Checkout", sentence: "Refunds take 5 days.", foundInCode })).rejects.toThrow(InvalidRule);
  });

});
