import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listUntakenDeltas } from "../src/core/deltas";
import { limitWithdrawal } from "../src/core/products";
import { approvalSeen, getRule, PendingChanged } from "../src/core/rules";
import type { SpaceDb } from "../src/core/texts";
import { connect, send } from "./ci";
import { createRule, takeDelta, withdrawApproval } from "./core";
import { approvePending, withTestDb } from "./db";

let db: SpaceDb;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await withTestDb());
});
afterEach(async () => {
  await close();
});

const why = "Approved by mistake.";

async function takenRule(): Promise<string> {
  const { id } = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Refunds take 5 days." });
  await approvePending(db, id, "marina");
  await takeDelta(db, id, { version: 1, by: "theo" });
  return id;
}
const withdraw = (id: string) => withdrawApproval(db, id, { version: 1, by: "BetoFrega", reason: why });
const merge = async (id: string) => {
  await connect(db);
  await send(db, { pullRequests: [{ number: 12, mergedAt: "2026-12-20T10:00:00Z", description: `Implements ${id} v1` }] });
};

describe("until when a product lets an approval be withdrawn (RULARK-123 v1)", () => {
  it("refuses a taken version on a product set to 'until someone takes it to build', and changes nothing", async () => {
    const id = await takenRule();
    await limitWithdrawal(db, "SHOP", "taken");
    await expect(withdraw(id)).rejects.toThrow(`v1 of ${id} was taken to build by theo, so its approval cannot be withdrawn`);
    expect(await getRule(db, id)).toMatchObject({ status: "approved", takes: [{ takenBy: "theo", releasedAt: null }] });
  });

  it("lets a Merged version wait again on a product set to 'at any time', and its Delta stays taken", async () => {
    const id = await takenRule();
    await merge(id);
    await limitWithdrawal(db, "SHOP", "always");
    expect(await withdraw(id)).toMatchObject({ status: "pending", approved: null, pending: { number: 1 }, takes: [{ takenBy: "theo", releasedAt: null }], marks: { merged: { version: 1, approvalWithdrawn: true } } });
    await approvePending(db, id, "marina");
    expect(await listUntakenDeltas(db, "SHOP")).toEqual([]);
  });

  it("refuses the withdrawal from a page loaded before the version was Merged (RULARK-148 v1)", async () => {
    const id = await takenRule();
    await limitWithdrawal(db, "SHOP", "always");
    const seen = approvalSeen(await getRule(db, id));
    await merge(id);
    await expect(withdrawApproval(db, id, { version: 1, by: "BetoFrega", reason: why, seen })).rejects.toThrow(PendingChanged);
  });
});
