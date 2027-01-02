import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRule as createAs, getRule, listRules, lowerImpact, questionSeen } from "../src/core/rules";
import type { SpaceDb } from "../src/core/texts";
import { createApp } from "../src/app";
import { approvePending, withTestDb } from "./db";
import { changeRule, createRule, withdrawPending } from "./core";
import { failOnLog } from "./mcp-client";

let db: SpaceDb;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await withTestDb());
});
afterEach(async () => {
  await close();
});

const rule = (lowImpactBecause?: string) => createRule(db, { product: "SHOP", area: "Refunds", sentence: "Refunds are listed newest first.", reason: "Support reads the last one.", lowImpactBecause });
const get = async (path: string) => (await createApp({ db, log: failOnLog }).fetch(new Request(`http://localhost${path}`))).text();
const page = (id: string) => get(`/rules/${id}`);

describe("the impact of a Rule", () => {
  it("is high until declared low, and its page says why it is low (RULARK-266 v1)", async () => {
    const high = await rule();
    expect(high.pending!.lowImpactBecause).toBeNull();
    expect(await page(high.id)).toContain("High impact");
    const low = await createRule(db, { product: "SHOP", area: "Refunds", sentence: "Refunds show their date.", lowImpactBecause: "Only a column." });
    expect(await page(low.id)).toContain("Low impact: Only a column.");
  });

  it("refuses a low one without why, and stores nothing (RULARK-266 v1)", async () => {
    await expect(rule(" ")).rejects.toThrow("why the impact is low");
    await expect(getRule(db, "SHOP-001")).rejects.toThrow();
  });

  it("is high on a change that does not say why, and the version before it stays low (RULARK-266 v1)", async () => {
    const { id } = await rule("Only an order.");
    await approvePending(db, id);
    const changed = await changeRule(db, id, { sentence: "Refunds are listed oldest first.", changeReason: "Asked." });
    expect([changed.approved!.lowImpactBecause, changed.pending!.lowImpactBecause]).toEqual(["Only an order.", null]);
    const back = await withdrawPending(db, id, { by: "Beto", reason: "No." });
    expect(back.approved!.lowImpactBecause).toBe("Only an order.");
    const kept = await changeRule(db, id, { sentence: "Refunds are listed oldest first.", changeReason: "Asked.", lowImpactBecause: "Still only an order." });
    expect(kept.pending!.lowImpactBecause).toBe("Still only an order.");
  });

  it("is not lowered by a change to a high Rule (RULARK-266 v1)", async () => {
    const { id } = await rule();
    await expect(changeRule(db, id, { sentence: "Refunds are listed oldest first.", lowImpactBecause: "Only an order." })).rejects.toThrow("only a person lowers it");
  });

  it("is lowered by a person who says why, and read on the page they saw (RULARK-266 v1)", async () => {
    const created = await rule();
    const seen = questionSeen(created);
    await expect(lowerImpact(db, created.id, { version: 1, because: "", seen })).rejects.toThrow("why the impact is low");
    const lowered = await lowerImpact(db, created.id, { version: 1, because: "Only an order.", seen });
    expect(lowered.pending!.lowImpactBecause).toBe("Only an order.");
    const other = await createRule(db, { product: "SHOP", area: "Refunds", sentence: "Refunds show who asked." });
    await changeRule(db, other.id, { sentence: "Refunds show the card." });
    await expect(lowerImpact(db, other.id, { version: 1, because: "A column.", seen: questionSeen(other) })).rejects.toThrow("changed after you opened");
  });

  it("keeps who set it low, and lets a change raise it without another text (RULARK-314 v1, RULARK-277 v2)", async () => {
    const agent = await createAs(db, { product: "SHOP", area: "Refunds", sentence: "Refunds show a total.", lowImpactBecause: "Only an order." }, { by: "Beto", via: "step" });
    expect(agent.pending!.lowImpactVia).toBe("step");
    const raised = await changeRule(db, agent.id, { lowImpactBecause: null });
    expect([raised.pending!.number, raised.pending!.lowImpactBecause, raised.pending!.lowImpactVia]).toEqual([1, null, null]);
    const lowered = await lowerImpact(db, agent.id, { version: 1, because: "A column." });
    expect(lowered.pending!.lowImpactVia).toBe("web");
    const retried = await changeRule(db, agent.id, { lowImpactBecause: "A column." });
    expect(retried.pending!.lowImpactVia).toBe("web");
    await approvePending(db, agent.id);
    const higher = await changeRule(db, agent.id, { lowImpactBecause: null, changeReason: "It also deletes." });
    expect([higher.approved!.lowImpactBecause, higher.pending!.number, higher.pending!.lowImpactBecause]).toEqual(["A column.", 2, null]);
  });

  it("lists only the low ones, each with why and which version (RULARK-315 v1, RULARK-316 v1)", async () => {
    const { id } = await rule("Only an order.");
    await approvePending(db, id);
    await changeRule(db, id, { sentence: "Refunds are listed oldest first.", changeReason: "Asked." });
    await createRule(db, { product: "SHOP", area: "Refunds", sentence: "Refunds need a receipt." });

    const listed = await listRules(db, { product: "SHOP", lowImpact: true });
    expect(listed.map((r) => [r.id, r.lowImpact!.map((v) => [v.version, v.approved, v.because])])).toEqual([[id, [[1, true, "Only an order."]]]]);

    const html = await get("/?impact=low");
    expect(html).toContain("Approved v1: Low impact: Only an order.");
    expect(html).toContain("Pending v2: High impact");
    expect(html).not.toContain("Refunds need a receipt.");
  });
});
