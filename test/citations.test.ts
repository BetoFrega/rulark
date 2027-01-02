import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { citationParts } from "../src/core/citations";
import { getRule, listRules } from "../src/core/rules";
import type { SpaceDb } from "../src/core/texts";
import { registerProduct } from "../src/core/products";
import { approvePending, withTestDb } from "./db";
import { connectMcp, failOnLog } from "./mcp-client";
import { waitingTransitions } from "./waiting-scenario";
import { archiveRules, changeRule, createRule, moveRule, setRefinement, withdrawApproval } from "./core";

let db: SpaceDb;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await withTestDb());
});
afterEach(async () => {
  await close();
});

const add = async (sentence: string, approve = false) => {
  const { id } = await createRule(db, { product: "SHOP", area: "Rules", sentence });
  if (approve) await approvePending(db, id);
  return id;
};
const rewrite = (id: string, sentence: string) => changeRule(db, id, { sentence, changeReason: "Because." });
const marked = async (id: string) => (await getRule(db, id)).refinement !== null;
const move = (id: string, kind: "archive" | "unarchive" | "put_in_icebox") => moveRule(db, id, kind, { by: "Beto", reason: kind });

async function page(path: string): Promise<string> {
  const response = await createApp({ db, log: failOnLog }).fetch(new Request(`http://rulark.test${path}`));
  return response.text();
}
const textOf = (html: string) => html.replace(/<template[^]*?<\/template>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("citations", () => {
  it("RULARK-288 v1: reads [words](ID) as a citation and a bare id as text", () => {
    expect(citationParts("See [taking a Delta](SHOP-006) and SHOP-007, [x].")).toEqual(["See ", { words: "taking a Delta", id: "SHOP-006" }, " and SHOP-007, [x]."]);
  });

  it("refuses a citation of no Rule of the product and of the Rule itself (RULARK-282 v2)", async () => {
    await registerProduct(db, { name: "Cafe", prefix: "CAFE" });
    const { id: elsewhere } = await createRule(db, { product: "CAFE", area: "Rules", sentence: "Coffee." });
    await expect(add("As [this](SHOP-900) says.")).rejects.toThrow("SHOP-900, which is not a Rule of SHOP");
    await expect(add(`As [coffee](${elsewhere}) says.`)).rejects.toThrow("which is not a Rule of SHOP");
    const a = await add("Options.");
    await expect(rewrite(a, `Options of [myself](${a}).`)).rejects.toThrow(`${a} cannot cite itself.`);
    expect((await getRule(db, a)).pending!.sentence).toBe("Options.");
  });

  it("RULARK-283 v2: an approved version waits for the Rules it cites, and takes effect with them", async () => {
    await registerProduct(db, { name: "Wait", prefix: "WAIT" });
    await waitingTransitions(db, "WAIT");
  });

  it("RULARK-284 v1: shows, before approving, what the version waits for and what approving puts into effect", async () => {
    const a = await add("Options are few.");
    const b = await add(`Uses [the options](${a}).`, true);
    const c = await add(`Also uses [the options](${a}).`, true);
    const d = await add(`Counts [the uses](${b}).`);
    expect(textOf(await page(`/rules/${d}`))).toContain(`Once approved, v1 waits for ${b} before it takes effect. Rules this version would wait for ${b}`);
    const html = textOf(await page(`/rules/${a}`));
    expect(html).toContain(`Rules that cite this one ${b} Approving puts it into effect. Uses the options . ${c} Approving puts it into effect.`);
    expect(textOf(await page(`/rules/${b}`))).toContain(`v1 approved, waiting for ${a} No version in effect`);
  });

  it("RULARK-296 v1: offers a waiting version to build with what it waits for, and says it is not approved to be built", async () => {
    const a = await add("Options.");
    const b = await add(`Uses [the options](${a}).`, true);
    const client = await connectMcp({ db, log: failOnLog });
    const { structuredContent: listed } = await client.callTool({ name: "list_deltas", arguments: { product: "SHOP" } });
    expect(listed).toMatchObject({ deltas: [{ ruleId: b, toVersion: 1, waitingFor: [a] }] });
    const { structuredContent: rule } = await client.callTool({ name: "get_rule", arguments: { id: b } });
    expect(rule).toMatchObject({ approved: null, waiting: { number: 1 }, waitingFor: [a] });
    expect((rule as { note: string }).note).toContain("not approved to be built until it takes effect");
  });

  it("RULARK-285 v1: marks the direct citers when the approved version is replaced or withdrawn, not for a pending one", async () => {
    const a = await add("Options.", true);
    const b = await add(`Uses [the options](${a}).`, true);
    const c = await add(`Uses [that use](${b}).`, true);
    await rewrite(a, "More options.");
    expect(await marked(b)).toBe(false);
    await approvePending(db, a);
    expect([await marked(b), await marked(c)]).toEqual([true, false]);
    expect((await getRule(db, b)).status).toBe("approved");
    await setRefinement(db, b, false);
    await withdrawApproval(db, a, { by: "Beto", version: 2, reason: "Wrong." });
    expect([await marked(b), await marked(c)]).toEqual([true, false]);
  });

  it("RULARK-287 v1: refuses to set aside a cited Rule unless its citers go in the same request, and marks one that comes back", async () => {
    const a = await add("Options.");
    const b = await add(`Uses [the options](${a}).`);
    await expect(move(a, "archive")).rejects.toThrow(`${a} is cited by ${b}.`);
    await expect(move(a, "put_in_icebox")).rejects.toThrow(`${a} is cited by ${b}.`);
    await archiveRules(db, [a, b], { by: "Beto", reason: "Gone." });
    expect((await move(b, "unarchive")).refinement).toMatchObject({ by: "Beto" });
  });

  it("shows words in the list and title, a link in the sentence, and ships the cited Rules with the page (RULARK-288 v1, RULARK-289 v1)", async () => {
    const a = await add("Options are few.", true);
    const b = await add(`Uses [the options](${a}).`, true);
    await rewrite(a, "Options are many.");
    const html = await page(`/rules/${b}`);
    expect(html).toContain(`<title>${b}: Uses the options. · Rulark</title>`);
    expect(html).toContain(`<a class="cite" href="/rules/${a}" data-cite="${a}">the options</a>`);
    const card = new RegExp(`<template data-cited="${a}">[^]*?</template>`).exec(html)![0];
    expect(textOf(card.replace(/<\/?template[^>]*>/g, ""))).toBe(` ${a} v1 approved A change waits, v2 Options are few. Open ${a} `);
    expect((await listRules(db, { product: "SHOP", text: "uses the options" })).map((r) => r.id)).toEqual([b]);
  });

  it("RULARK-284 v1: shows who cites a Rule whose change waits", async () => {
    const a = await add("Options are few.", true);
    const b = await add(`Uses [the options](${a}).`, true);
    await rewrite(b, `Uses all of [the options](${a}).`);
    expect(textOf(await page(`/rules/${a}`))).not.toContain("Rules that cite this one");
    await rewrite(a, "Options are many.");
    expect(textOf(await page(`/rules/${a}`))).toContain(`Rules that cite this one ${b} v1, in effect: Uses the options . v2, waits: Uses all of the options .`);
  });

  it("RULARK-286 v1: says in the history which version of each cited Rule was in effect at approval", async () => {
    const a = await add("Options are few.", true);
    const b = await add(`Uses [the options](${a}).`, true);
    await rewrite(a, "Options are many.");
    await approvePending(db, a);
    expect(textOf(await page(`/rules/${b}`))).toContain(`Cited then: ${a} v1`);
  });

  it("RULARK-288 v1: marks a change of the cited id, under the same words, as a change to the sentence", async () => {
    const a = await add("Options.", true);
    const b = await add("Other options.", true);
    const c = await add(`Uses [the options](${a}).`, true);
    await rewrite(c, `Uses [the options](${b}).`);
    const html = await page(`/rules/${c}`);
    expect(html).toContain(`<del><span class="hidden-text">Removed: </span><a class="cite" href="/rules/${a}" data-cite="${a}">the options</a>.</del> <ins><span class="hidden-text">Added: </span><a class="cite" href="/rules/${b}" data-cite="${b}">the options</a>.</ins>`);
  });

  it("gives an agent what each cited Rule says (RULARK-282 v1)", async () => {
    const a = await add("Options are few.", true);
    const b = await add("Undecided.");
    const c = await add(`Uses [options](${a}) and [more](${b}).`);
    await rewrite(a, "Options are many.");
    const client = await connectMcp({ db, log: failOnLog });
    const result = await client.callTool({ name: "get_rule", arguments: { id: c } });
    expect((result.structuredContent as { cites: unknown }).cites).toEqual([
      { id: a, sentence: "Options are few." },
      { id: b, sentence: null },
    ]);
  });
});
