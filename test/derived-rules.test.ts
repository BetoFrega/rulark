import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getRule } from "../src/core/rules";
import type { SpaceDb } from "../src/core/texts";
import { createApp } from "../src/app";
import { approvePending, withTestDb } from "./db";
import { changeRule, createRule, moveRule, setRefinement, withdrawApproval } from "./core";
import { failOnLog } from "./mcp-client";

let db: SpaceDb;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await withTestDb());
});
afterEach(async () => {
  await close();
});

const rule = (sentence: string, derivedFrom?: string) => createRule(db, { product: "SHOP", area: "Refunds", sentence, derivedFrom });

async function approvedSource(): Promise<string> {
  const { id } = await rule("A refund takes 5 days.");
  await approvePending(db, id);
  return id;
}

describe("a derived Rule", () => {
  it("names the Rule it derives from, and its page links to it (RULARK-264 v1)", async () => {
    const source = await approvedSource();
    const derived = await rule("A partial refund takes 5 days.", source);

    expect(derived.derivedFrom).toBe(source);
    const page = await (await createApp({ db, log: failOnLog }).fetch(new Request(`http://localhost/rules/${derived.id}`))).text();
    expect(page).toMatch(new RegExp(`Derived from <a href="/rules/${source}[^"]*">${source}</a>`));
  });

  it("cannot name a Rule with no approved version (RULARK-264 v1)", async () => {
    const { id } = await rule("A refund takes 5 days.");
    await expect(rule("A partial refund takes 5 days.", id)).rejects.toThrow(`${id} has no approved version`);
  });

  it.each([
    ["gets a new approved version", async (id: string) => {
      await changeRule(db, id, { sentence: "A refund takes 3 days.", changeReason: "Faster bank." });
      await approvePending(db, id);
    }],
    ["loses its approval", (id: string) => withdrawApproval(db, id, { by: "Beto", version: 1, reason: "Wrong." })],
    ["is archived", (id: string) => moveRule(db, id, "archive", { by: "Beto", reason: "No refunds." })],
  ])("is marked for refinement when its source %s (RULARK-265 v1)", async (_, happens) => {
    const source = await approvedSource();
    const derived = await rule("A partial refund takes 5 days.", source);
    await happens(source);

    expect((await getRule(db, derived.id)).refinement).not.toBeNull();
  });

  it("keeps the mark someone else put on it (RULARK-265 v1)", async () => {
    const source = await approvedSource();
    const derived = await rule("A partial refund takes 5 days.", source);
    await setRefinement(db, derived.id, true, "Ana");
    await moveRule(db, source, "archive", { by: "Beto", reason: "No refunds." });

    expect((await getRule(db, derived.id)).refinement?.by).toBe("Ana");
  });
});

describe("a Rule derived from one that cites another", () => {
  const cited = async () => {
    const { id: target } = await rule("A refund goes to the card that paid.");
    await approvePending(db, target);
    const { id: source } = await rule(`A return is refunded as [the refund rule](${target}) says.`);
    await approvePending(db, source);
    return { target, source };
  };

  it("is marked for refinement when its source stops being in effect (RULARK-265 v1)", async () => {
    const { target, source } = await cited();
    const derived = await rule("A partial return is refunded in part.", source);
    await withdrawApproval(db, target, { by: "Beto", version: 1, reason: "Wrong." });

    expect((await getRule(db, derived.id)).refinement).not.toBeNull();
  });

  it("cannot name a source that waits for a cited Rule (RULARK-264 v1)", async () => {
    const { target, source } = await cited();
    await withdrawApproval(db, target, { by: "Beto", version: 1, reason: "Wrong." });

    await expect(rule("A partial return is refunded in part.", source)).rejects.toThrow(`${source} has no approved version in effect`);
  });
});
