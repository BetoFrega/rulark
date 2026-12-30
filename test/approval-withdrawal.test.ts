import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { listUntakenDeltas } from "../src/core/deltas";
import { approvalSeen, approveRule, getRule, historyOf, listRules, load, PendingChanged } from "../src/core/rules";
import type { SpaceDb } from "../src/core/texts";
import { connect, send } from "./ci";
import { changeRule, createRule, moveRule, recordPullRequest, releaseDelta, takeDelta, withdrawApproval, withdrawPending } from "./core";
import { approvePending, withTestDb } from "./db";

let db: SpaceDb;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await withTestDb());
});
afterEach(async () => {
  await close();
});

const by = "BetoFrega";
const why = "Approved by mistake.";
const pr = "https://github.com/acme/shop/pull/12";

async function draft(sentence = "Refunds take 5 days."): Promise<string> {
  return (await createRule(db, { product: "SHOP", area: "Checkout", sentence })).id;
}
async function approved(sentence?: string): Promise<string> {
  return (await approvePending(db, await draft(sentence), "marina")).id;
}
async function change(id: string, sentence: string) {
  return changeRule(db, id, { sentence, changeReason: "Faster." });
}
// A Rule with approved v1 and approved v2.
async function twice(): Promise<string> {
  const id = await approved();
  await change(id, "Refunds take 2 days.");
  await approvePending(db, id, "marina");
  return id;
}
const withdraw = (id: string, version: number) => withdrawApproval(db, id, { version, by, reason: why });
const ranges = async () => (await listUntakenDeltas(db, "SHOP")).map((d) => [d.ruleId, d.fromVersion, d.toVersion]);
const taken = { approvedBy: "marina", withdrawnBy: by, reason: why };

describe("withdrawing an approval (RULARK-119 v2)", () => {
  it("sends the version back to wait, brings back the one before it, and keeps who approved and who withdrew", async () => {
    const id = await twice();
    const rule = await withdraw(id, 2);

    expect(rule).toMatchObject({ status: "pending", approved: { number: 1 }, pending: { number: 2, approvedAt: null, approvedBy: null, approvalWithdrawals: [{ ...taken, outcome: null }] } });
    expect(await ranges()).toEqual([[id, null, 1]]);
    expect(await listRules(db, { product: "SHOP" })).toMatchObject([{ sentence: "Refunds take 5 days." }]);
  });

  it("leaves a Rule approved only once with nothing in effect and nothing to build", async () => {
    const id = await approved();
    expect(await withdraw(id, 1)).toMatchObject({ status: "pending", approved: null, pending: { number: 1 }, wasApproved: true });
    expect(await ranges()).toEqual([]);
  });

  it("lets the same version be approved and withdrawn again, keeping each time", async () => {
    const id = await approved();
    await withdraw(id, 1);
    expect(await approvePending(db, id, "Ana")).toMatchObject({ status: "approved", approved: { number: 1, approvedBy: "Ana" }, pending: null });
    const rule = await withdrawApproval(db, id, { version: 1, by, reason: "Still wrong." });
    expect(rule.pending!.approvalWithdrawals).toMatchObject([
      { approvedBy: "marina", reason: why, outcome: "approved" },
      { approvedBy: "Ana", reason: "Still wrong.", outcome: null },
    ]);
  });

  it("keeps a newer version waiting, and puts the withdrawn one in the history", async () => {
    const id = await twice();
    await change(id, "Refunds take 1 day.");
    expect(await withdraw(id, 2)).toMatchObject({ approved: { number: 1 }, pending: { number: 3 } });
    expect(historyOf(await load(db, id)).map((e) => [e.version.number, e.version.approvedBy])).toEqual([[2, null], [1, "marina"]]);
    // Approving or withdrawing the newer one does not bring v2 back to wait.
    expect(await withdrawPending(db, id, { by, reason: "Not wanted." })).toMatchObject({ status: "approved", approved: { number: 1 }, pending: null });
  });

  it("keeps who withdrew the change when the version that waits again is withdrawn", async () => {
    const id = await twice();
    await withdraw(id, 2);
    const rule = await withdrawPending(db, id, { by: "Ana", reason: "Not wanted." });
    expect(rule).toMatchObject({ status: "approved", approved: { number: 1 }, pending: null });
    const [latest] = historyOf(await load(db, id));
    expect(latest!.version).toMatchObject({ number: 2, withdrawnBy: "Ana", withdrawnReason: "Not wanted.", approvalWithdrawals: [{ ...taken, outcome: "withdrawn" }] });
  });

  it("does nothing on the same call twice, and refuses a version that is not in effect", async () => {
    const id = await twice();
    const once = await withdraw(id, 2);
    expect(await withdraw(id, 2)).toEqual(once);
    await expect(withdrawApproval(db, id, { version: 2, by: "Ana", reason: why })).rejects.toThrow(`v2 of ${id} is not in effect`);
  });

  it("refuses a blank reason and a Rule that is archived", async () => {
    const id = await approved();
    await expect(withdrawApproval(db, id, { version: 1, by, reason: " " })).rejects.toThrow("reason must not be blank");
    await moveRule(db, id, "archive", { by, reason: "Old." });
    await expect(withdraw(id, 1)).rejects.toThrow(`${id} is archived`);
  });

  it("refuses to approve from a page loaded before the approval was withdrawn, though the text is the same (RULARK-148 v1)", async () => {
    const id = await approved();
    await change(id, "Refunds take 2 days.");
    const reviewed = (await getRule(db, id)).pending!;
    await approvePending(db, id);
    await withdraw(id, 2);
    await expect(approveRule(db, id, { by, reviewed })).rejects.toThrow(PendingChanged);

  });

  it("keeps why a waiting change was made when only its sentence changes and no version is in effect (RULARK-119 v2)", async () => {
    const id = await approved();
    await change(id, "Refunds take 2 days.");
    await withdraw(id, 1);
    await changeRule(db, id, { sentence: "Refunds take 1 day." });
    expect(await getRule(db, id)).toMatchObject({ approved: null, pending: { changeReason: "Faster." } });
  });

  it("refuses a new Rule with the sentence that a withdrawal put back in effect (RULARK-119 v2)", async () => {
    const id = await twice();
    await withdraw(id, 2);
    await expect(draft("Refunds take 5 days.")).rejects.toThrow(`${id} in Area Checkout already has this sentence.`);
  });

  it("refuses an action from a page whose versions changed under it (RULARK-148 v1)", async () => {
    const id = await twice();
    await change(id, "Refunds take 1 day.");
    const seen = approvalSeen(await getRule(db, id));
    const reviewed = { ...(await getRule(db, id)).pending!, approved: 2 };
    await change(id, "Refunds take 3 days.");
    await expect(withdrawApproval(db, id, { version: 2, by, reason: why, seen })).rejects.toThrow(PendingChanged);

    await change(id, "Refunds take 1 day.");
    await withdraw(id, 2);
    await expect(approveRule(db, id, { by, reviewed })).rejects.toThrow(PendingChanged);
  });

  it("refuses the withdrawal from a page where no newer version waited yet (RULARK-148 v1)", async () => {
    const id = await twice();
    const seen = approvalSeen(await getRule(db, id));
    await change(id, "Refunds take 1 day.");
    await expect(withdrawApproval(db, id, { version: 2, by, reason: why, seen })).rejects.toThrow(PendingChanged);
    expect(await getRule(db, id)).toMatchObject({ approved: { number: 2 }, pending: { number: 3 } });
  });

  it("refuses the withdrawal from a page that did not show the take as it is now (RULARK-148 v1)", async () => {
    const id = await twice();
    await takeDelta(db, id, { version: 2, by: "theo" });
    const beforeRetake = approvalSeen(await getRule(db, id));
    await releaseDelta(db, id, { version: 2, by: "theo", reason: "Later." });
    await takeDelta(db, id, { version: 2, by: "theo" });
    await expect(withdrawApproval(db, id, { version: 2, by, reason: why, seen: beforeRetake })).rejects.toThrow(PendingChanged);

    const beforePullRequest = approvalSeen(await getRule(db, id));
    await recordPullRequest(db, id, { version: 2, pullRequest: pr });
    await expect(withdrawApproval(db, id, { version: 2, by, reason: why, seen: beforePullRequest })).rejects.toThrow(PendingChanged);
  });

  it("withdraws a change that waits again below one already withdrawn with the same reason", async () => {
    const id = await twice();
    const dropped = { by, reason: "Not wanted." };
    await change(id, "Refunds take 1 day.");
    await withdrawPending(db, id, dropped);
    await withdraw(id, 2);
    expect(await withdrawPending(db, id, dropped)).toMatchObject({ approved: { number: 1 }, pending: null });
    expect(await withdrawPending(db, id, dropped)).toMatchObject({ approved: { number: 1 }, pending: null });
  });

  it("says why a waiting change cannot be withdrawn when no version is approved now", async () => {
    const id = await approved();
    await change(id, "Refunds take 2 days.");
    await withdraw(id, 1);
    await expect(withdrawPending(db, id, { by, reason: "Not wanted." })).rejects.toThrow(`${id} has no approved version now`);
    await expect(moveRule(db, id, "put_in_icebox", { by, reason: "Later." })).rejects.toThrow(/only never-approved Rules can be put in the icebox\.$/);
  });

  it("still counts the Rule as approved once, so it cannot go to the icebox", async () => {
    const id = await approved();
    await withdraw(id, 1);
    await expect(moveRule(db, id, "put_in_icebox", { by, reason: "Later." })).rejects.toThrow(`${id} was approved before`);
  });

  it("is a record that the database refuses to rewrite or delete", async () => {
    const id = await approved();
    await withdraw(id, 1);
    for (const statement of [sql`update approval_withdrawals set reason = 'Other.'`, sql`delete from approval_withdrawals`]) {
      await expect(db.execute(statement)).rejects.toMatchObject({ cause: { message: expect.stringContaining("cannot be changed or deleted") } });
    }
  });
});

describe("withdrawing an approval of a version taken to build (RULARK-121 v1)", () => {
  it("ends the take with the same reason, so no pull request can be recorded", async () => {
    const id = await approved();
    await takeDelta(db, id, { version: 1, by: "theo" });
    const rule = await withdraw(id, 1);
    expect(rule.takes).toMatchObject([{ takenBy: "theo", releasedBy: by, releaseReason: why }]);
    await expect(recordPullRequest(db, id, { version: 1, pullRequest: pr })).rejects.toThrow("Nobody holds a Delta");
    await expect(takeDelta(db, id, { version: 1, by: "theo" })).rejects.toThrow("has no approved v1");
  });

  it("leaves the version before it to take, unless someone already took it", async () => {
    const free = await twice();
    await takeDelta(db, free, { version: 2, by: "theo" });
    await withdraw(free, 2);
    expect(await ranges()).toEqual([[free, null, 1]]);

    const held = await approved("Totals include tax.");
    await takeDelta(db, held, { version: 1, by: "theo" });
    await change(held, "Totals include every tax.");
    await approvePending(db, held);
    await takeDelta(db, held, { version: 2, by: "theo" });
    await withdraw(held, 2);
    expect(await ranges()).toEqual([[free, null, 1]]);
  });

  it("refuses a version that is Merged, and changes nothing", async () => {
    const id = await approved();
    await connect(db);
    await send(db, { pullRequests: [{ number: 12, mergedAt: "2026-12-20T10:00:00Z", description: `Implements ${id} v1` }] });
    await expect(withdraw(id, 1)).rejects.toThrow(`v1 of ${id} is Merged, so its approval cannot be withdrawn`);
    expect(await getRule(db, id)).toMatchObject({ status: "approved", approved: { number: 1 } });
  });
});

describe("changing a version whose approval was withdrawn (RULARK-122 v1)", () => {
  it("keeps it in the history and creates a new pending version", async () => {
    const id = await twice();
    await withdraw(id, 2);
    await expect(change(id, "Refunds take 2 days.")).rejects.toThrow("It already waits for approval.");
    expect(await change(id, "Refunds take 3 days.")).toMatchObject({ pending: { number: 3, sentence: "Refunds take 3 days." } });
    const [latest] = historyOf(await load(db, id));
    expect(latest!.version).toMatchObject({ number: 2, sentence: "Refunds take 2 days.", approvalWithdrawals: [{ ...taken, outcome: "replaced" }] });
  });
});

describe("archiving a Rule whose approval was withdrawn (RULARK-016 v3)", () => {
  it("archives it when no version is Merged or taken", async () => {
    const id = await approved();
    await withdraw(id, 1);
    expect((await moveRule(db, id, "archive", { by, reason: "Old." })).place).toBe("archived");
  });

  it("refuses it as already built when the withdrawn version is Merged", async () => {
    const id = await approved();
    await connect(db);
    await takeDelta(db, id, { version: 1, by: "theo" });
    await recordPullRequest(db, id, { version: 1, pullRequest: pr });
    await withdraw(id, 1);
    await send(db, { pullRequests: [{ number: 12, mergedAt: "2026-12-20T10:00:00Z", description: "No Implements line." }] });
    await expect(moveRule(db, id, "archive", { by, reason: "Old." })).rejects.toThrow("is already built");
  });
});

describe("the marks of a version whose approval was withdrawn (RULARK-124 v1)", () => {
  it("show code merged afterwards, saying the approval was withdrawn", async () => {
    const id = await twice();
    await connect(db);
    await takeDelta(db, id, { version: 2, by: "theo" });
    await recordPullRequest(db, id, { version: 2, pullRequest: pr });
    await withdraw(id, 2);
    await send(db, {
      pullRequests: [{ number: 12, mergedAt: "2026-12-20T10:00:00Z", description: "No Implements line." }],
      deployment: { id: 501, pullRequests: [12] },
      tests: [{ name: `${id} v2`, passed: true }],
    });
    const mark = { version: 2, approvalWithdrawn: true, outdated: false };
    expect((await getRule(db, id)).marks).toMatchObject({ merged: { ...mark, url: pr }, deployed: mark, tested: mark });
  });

  it("do not count a pull request recorded on a take that someone released by hand", async () => {
    const id = await approved();
    await connect(db);
    await takeDelta(db, id, { version: 1, by: "theo" });
    await recordPullRequest(db, id, { version: 1, pullRequest: pr });
    await releaseDelta(db, id, { version: 1, by, reason: "Later." });
    await withdraw(id, 1);
    await send(db, { pullRequests: [{ number: 12, mergedAt: "2026-12-20T10:00:00Z", description: "" }] });
    expect((await getRule(db, id)).marks.merged).toBeNull();
  });
});
