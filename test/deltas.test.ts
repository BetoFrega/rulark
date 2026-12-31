import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SpaceDb } from "../src/core/texts";
import { listUntakenDeltas } from "../src/core/deltas";
import { getRule } from "../src/core/rules";
import { approvePending, connectInFirstSpace, spaceDb, withTestDb } from "./db";
import { connect, merged, send, shop } from "./ci";
import { releaseDelta, takeDelta, changeRule, createRule, recordPullRequest } from "./core";

let db: SpaceDb;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await withTestDb());
});
afterEach(async () => {
  await close();
});

const by = "BetoFrega";

async function approvedRule(sentence: string): Promise<string> {
  return (await approvePending(db, (await createRule(db, { product: "SHOP", area: "Checkout", sentence })).id)).id;
}
async function approveChange(id: string, sentence: string, changeReason: string): Promise<void> {
  await changeRule(db, id, { sentence, changeReason });
  await approvePending(db, id);
}
async function ranges() {
  return (await listUntakenDeltas(db, "SHOP")).map((d) => [d.ruleId, d.fromVersion, d.toVersion]);
}

describe("the Deltas nobody took (RULARK-005 v1, RULARK-009 v1)", () => {
  it("include a new Rule once it is approved, from nothing to its latest version", async () => {
    const draft = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Refunds v1." });
    expect(await ranges()).toEqual([]);
    await approvePending(db, draft.id);
    expect(await ranges()).toEqual([[draft.id, null, 1]]);

    await approveChange(draft.id, "Refunds v2.", "Faster");
    expect(await listUntakenDeltas(db, "SHOP")).toEqual([
      expect.objectContaining({ ruleId: draft.id, fromVersion: null, toVersion: 2, changes: null, target: expect.objectContaining({ sentence: "Refunds v2." }), changeReasons: [{ version: 2, reason: "Faster" }] }),
    ]);
  });

  it("run from the last version taken to the latest approved one, with every reason for the change in between", async () => {
    const refunds = await approvedRule("Refunds v1.");
    const shipping = await approvedRule("Shipping v1.");
    await takeDelta(db, refunds, { version: 1, by });
    await takeDelta(db, shipping, { version: 1, by });
    expect(await ranges()).toEqual([]);

    await approveChange(refunds, "Refunds v2.", "Faster");
    await approveChange(refunds, "Refunds v3.", "Cheaper");
    await changeRule(db, refunds, { sentence: "Refunds v4.", changeReason: "Not decided" });
    const [delta, ...others] = await listUntakenDeltas(db, "SHOP");
    expect(others).toEqual([]);
    expect(delta).toMatchObject({
      ruleId: refunds,
      fromVersion: 1,
      toVersion: 3,
      changes: { sentence: { from: "Refunds v1.", to: "Refunds v3." }, examples: null, reason: null },
      changeReasons: [
        { version: 2, reason: "Faster" },
        { version: 3, reason: "Cheaper" },
      ],
    });
  });
});

describe("taking a Delta", () => {
  it("records who took it and keeps the Rule's status (RULARK-006 v1, RULARK-007 v1)", async () => {
    const id = await approvedRule("Refunds v1.");
    expect(await takeDelta(db, id, { version: 1, by })).toMatchObject({ status: "approved", takes: [{ fromVersion: null, toVersion: 1, takenBy: by, releasedAt: null }] });
  });

  it("is refused when someone holds it, naming who, also for a version the held Delta covers (RULARK-010 v1)", async () => {
    const id = await approvedRule("Refunds v1.");
    await approveChange(id, "Refunds v2.", "Faster");
    await takeDelta(db, id, { version: 2, by });
    for (const version of [1, 2]) {
      await expect(takeDelta(db, id, { version, by: "someone" })).rejects.toThrow(`${by} already took the Delta of ${id} up to v2.`);
    }
    expect((await getRule(db, id)).takes).toHaveLength(1);
  });

  it("is refused when the Delta now ends at another version, or does not exist", async () => {
    const id = await approvedRule("Refunds v1.");
    await approveChange(id, "Refunds v2.", "Faster");
    await expect(takeDelta(db, id, { version: 1, by })).rejects.toThrow(`goes up to v2, not v1`);
    const draft = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Draft." });
    await expect(takeDelta(db, draft.id, { version: 1, by })).rejects.toThrow(`${draft.id} has no approved v1`);
  });

  it("gives the Delta to one of two agents that take it at once", async () => {
    const id = await approvedRule("Refunds v1.");
    const other = await connectInFirstSpace();
    try {
      const results = await Promise.allSettled([takeDelta(db, id, { version: 1, by: "one" }), takeDelta(spaceDb(other), id, { version: 1, by: "two" })]);
      const holder = (await getRule(db, id)).takes.map((t) => t.takenBy);
      expect(holder).toHaveLength(1);
      const refused = results.find((r) => r.status === "rejected") as PromiseRejectedResult;
      expect(refused.reason.message).toContain(`${holder[0]} already took`);
    } finally {
      await other.end();
    }
  });
});

describe("releasing a Delta (RULARK-011 v1)", () => {
  it("puts it back among the Deltas nobody took, whoever took it, and keeps who released it and why", async () => {
    const id = await approvedRule("Refunds v1.");
    await takeDelta(db, id, { version: 1, by: "someone" });
    await expect(releaseDelta(db, id, { version: 1, by, reason: " " })).rejects.toThrow("reason must not be blank");

    const released = await releaseDelta(db, id, { version: 1, by, reason: "Abandoned for two weeks" });
    expect(released.takes).toEqual([expect.objectContaining({ takenBy: "someone", releasedBy: by, releaseReason: "Abandoned for two weeks" })]);
    expect(await ranges()).toEqual([[id, null, 1]]);
    await expect(releaseDelta(db, id, { version: 1, by, reason: "Again" })).rejects.toThrow("there is nothing to release");

    await takeDelta(db, id, { version: 1, by });
    expect((await getRule(db, id)).takes.map((t) => t.takenBy)).toEqual(["someone", by]);
  });

  it("releases the latest Delta of a Rule first, then the earlier one", async () => {
    const id = await approvedRule("Refunds v1.");
    await takeDelta(db, id, { version: 1, by });
    await approveChange(id, "Refunds v2.", "Faster");
    await takeDelta(db, id, { version: 2, by: "someone" });
    await expect(releaseDelta(db, id, { version: 1, by, reason: "Stopped" })).rejects.toThrow(`someone holds a later Delta of ${id}, up to v2. Release that one first.`);

    await releaseDelta(db, id, { version: 2, by, reason: "Stopped" });
    expect(await ranges()).toEqual([[id, 1, 2]]);
    await releaseDelta(db, id, { version: 1, by, reason: "Stopped" });
    expect(await ranges()).toEqual([[id, null, 2]]);
  });
});

describe("who holds the version a Delta starts from (RULARK-251 v1)", () => {
  const holders = async () => (await listUntakenDeltas(db, "SHOP")).map((d) => d.holder);
  const pullRequest = `https://github.com/${shop.name}/pull/12`;

  async function changedAfterTake(): Promise<string> {
    const id = await approvedRule("Refunds v1.");
    await takeDelta(db, id, { version: 1, by });
    await approveChange(id, "Refunds v2.", "Faster");
    return id;
  }

  it("is named while that version is not Merged, with the pull request once one is recorded", async () => {
    await connect(db);
    const id = await changedAfterTake();
    expect(await holders()).toEqual([{ takenBy: by, takenVia: "asked", takenAt: expect.any(Date), pullRequest: null }]);
    await recordPullRequest(db, id, { version: 1, pullRequest });
    expect(await holders()).toEqual([expect.objectContaining({ pullRequest })]);
  });

  it("is not named once that version is Merged", async () => {
    await connect(db);
    const id = await changedAfterTake();
    await send(db, { pullRequests: [merged(12, `Implements ${id} v1`)] });
    expect(await holders()).toEqual([null]);
  });

  it("is not named once a later version is Merged", async () => {
    await connect(db);
    const id = await changedAfterTake();
    await send(db, { pullRequests: [merged(12, `Implements ${id} v2`)] });
    expect(await holders()).toEqual([null]);
  });

  it("is not named in a product with no connected repository", async () => {
    await changedAfterTake();
    expect(await holders()).toEqual([null]);
  });
});
