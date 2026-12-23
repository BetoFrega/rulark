import { AxeBuilder } from "@axe-core/playwright";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { releaseDelta, takeDelta } from "../src/core/deltas";
import { answerQuestion, askQuestion, changeRule, createRule, getRule, moveRule, withdrawPending } from "../src/core/rules";
import type { Db } from "../src/db/client";
import { start } from "../src/entry/node";
import { ConsentPage, NotAllowedPage, SignInPage } from "../src/web/pages";
import { databaseUrl } from "#test-env";
import { approvePending, withTestDb } from "./db";

// ACCESSIBILITY.md §5: an axe check for each web page in each state, in a real browser so that
// contrast and focus are checked too. Node only: the browser cannot run inside the Workers runtime.
let browser: Browser;
let page: Page;
let base: string;
let stop: () => Promise<void>;
let db: Db;
let close: () => Promise<void>;

beforeAll(async () => {
  const server = start({ databaseUrl: databaseUrl(), port: 0 });
  await new Promise((resolve) => server.server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.server.address() as AddressInfo).port}`;
  stop = server.stop;
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser.close();
  await stop();
});
beforeEach(async () => {
  ({ db, close } = await withTestDb());
  page = await (await browser.newContext()).newPage();
});
afterEach(async () => {
  await page.context().close();
  await close();
});

async function expectAccessible(path: string, origin = base) {
  await page.goto(origin + path);
  await expectNoViolations();
}

async function expectNoViolations() {
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

describe("web app accessibility", () => {
  it("has no axe violations on the list, empty and with Rules", async () => {
    await expectAccessible("/");
    await createRule(db, { area: "Rules", sentence: "Only a person approves a Rule." });
    await approvePending(db, (await createRule(db, { area: "Checkout", sentence: "Totals include tax." })).id);
    // Area names are free text; one with a space must not share an accessible name with another.
    await createRule(db, { area: "Checkout flow", sentence: "See https://example.com/a/very/long/path/that/must/wrap/at/320px" });
    const change = await createRule(db, { area: "Rules", sentence: "Before.", examples: ["Given X, when Y, then Z."], reason: "Why." });
    await approvePending(db, change.id);
    await changeRule(db, change.id, { changeReason: "Because.", sentence: "After." });
    await askQuestion(db, change.id, { version: 1, by: "Beto", reason: "Why this?" });
    await askQuestion(db, change.id, { version: 2, by: "Beto", reason: "Why this?" });
    const aside = { by: "Beto", reason: "Not now." };
    await moveRule(db, (await createRule(db, { area: "Rules", sentence: "Later." })).id, "put_in_icebox", aside);
    await moveRule(db, (await createRule(db, { area: "Rules", sentence: "Never." })).id, "archive", aside);
    await expectAccessible("/");
    await page.locator("details").evaluateAll((all) => all.forEach((d) => d.setAttribute("open", "")));
    await expectNoViolations();
  });

  it("has no axe violations on the Rule page in each state", async () => {
    const rule = await createRule(db, {
      area: "Rules",
      sentence: "Only a person approves a Rule.",
      examples: ["Given RULE-001 is pending, when the agent calls MCP, then no tool approves it."],
      reason: "Approval is the PO's decision.",
    });
    await expectAccessible(`/rules/${rule.id}`);
    await approvePending(db, rule.id, "Beto");
    await expectAccessible(`/rules/${rule.id}?result=approved`);
    await expectAccessible(`/rules/${rule.id}?result=nothing-to-approve`);
    await changeRule(db, rule.id, { changeReason: "Because.", sentence: "Only a person approves a Rule, in the web app.", examples: ["Given X, when Y, then Z."], reason: null });
    await expectAccessible(`/rules/${rule.id}`);
    await expectAccessible(`/rules/${rule.id}?result=pending-changed`);
    await changeRule(db, rule.id, { changeReason: "Because.", examples: ["Given Z, when Y, then X.", "Given X, when Y, then Z."] });
    await expectAccessible(`/rules/${rule.id}`);
    await approvePending(db, rule.id, "Beto");
    await expectAccessible(`/rules/${rule.id}?result=approved`);
    await changeRule(db, rule.id, { changeReason: "Because.", sentence: "A change nobody wants." });
    await withdrawPending(db, rule.id, { by: "Beto", reason: "Not wanted." });
    await expectAccessible(`/rules/${rule.id}`);
  });

  it("has no axe violations on the Rule page with questions, Deltas and moves, and on the error pages", async () => {
    const by = "Beto";
    const rule = await createRule(db, { area: "Rules", sentence: "Draft." });
    await moveRule(db, rule.id, "archive", { by, reason: "Not wanted." });
    await expectAccessible(`/rules/${rule.id}?result=archive`);
    await moveRule(db, rule.id, "unarchive", { by, reason: "Wanted." });
    await approvePending(db, rule.id);
    await takeDelta(db, rule.id, { version: 1, by });
    await releaseDelta(db, rule.id, { version: 1, by, reason: "Later." });
    const asked = await askQuestion(db, rule.id, { version: 1, by, reason: "Really?" });
    await answerQuestion(db, rule.id, { question: asked.approved!.questions[0]!.id, by, answer: "Yes." });
    await changeRule(db, rule.id, { changeReason: "Because.", sentence: "Better." });
    await askQuestion(db, rule.id, { version: 2, by, reason: "Sure?" });
    await changeRule(db, rule.id, { changeReason: "Because.", sentence: "Best." });
    await expectAccessible(`/rules/${rule.id}`);
    await page.locator("details").evaluateAll((all) => all.forEach((d) => d.setAttribute("open", "")));
    await expectNoViolations();
    await expectAccessible("/rules/RULE-999");
    await expectAccessible("/nope");
  });

  it("has no axe violations on the error page", async () => {
    const broken = start({ databaseUrl: "postgres://postgres:postgres@127.0.0.1:1/none", port: 0 });
    await new Promise((resolve) => broken.server.once("listening", resolve));
    await expectAccessible("/", `http://127.0.0.1:${(broken.server.address() as AddressInfo).port}`);
    await broken.stop();
  });

  it("has no axe violations on the sign-in pages of the Workers entry", async () => {
    // The Node server has no sign-in, so these pages are rendered on their own.
    for (const html of [
      SignInPage({ oauthQuery: undefined, failed: false }),
      SignInPage({ oauthQuery: "sig=x", failed: true }),
      NotAllowedPage(),
      ConsentPage({ clientName: "Claude Code", redirectHost: "127.0.0.1:33418", login: "BetoFrega", oauthQuery: "sig=x" }),
    ]) {
      await page.setContent(String(html));
      await expectNoViolations();
    }
  });

  it("shows the whole outcome above the next Rule on a small viewport", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await createRule(db, { area: "Rules", sentence: `Rule number ${i}.`, examples: ["Given X, when Y, then Z."] })).id);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(`${base}/?result=pending-changed&rule=${ids[1]}`);
    const box = (await page.getByRole("status").boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(640);
  });

  it("reflows at 320 px without horizontal scrolling", async () => {
    const rule = await createRule(db, { area: "Rules", sentence: "See https://example.com/a/very/long/path/that/must/wrap/at/320px/without/scrolling" });
    await page.setViewportSize({ width: 320, height: 640 });
    for (const path of ["/", `/rules/${rule.id}`]) {
      await page.goto(base + path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    }
  });

  it("approves from the list, shows the next Rule under the outcome, and ignores the second click of a double click", async () => {
    const examples = Array.from({ length: 6 }, (_, i) => `Given case ${i}, when the PO reads the Rule, then its text is long enough to need scrolling.`);
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) ids.push((await createRule(db, { area: "Rules", sentence: `Rule number ${i}.`, examples, reason: "Why." })).id);
    await page.goto(base);

    const approve = (id: string) => page.getByRole("button", { name: `Approve ${id} v1` });
    await approve(ids[2]!).click();
    await page.waitForURL(`**/?result=approved&rule=${ids[2]}`);
    expect(await page.getByRole("status").evaluate((el) => el === document.activeElement)).toBe(true);
    const next = (await approve(ids[3]!).boundingBox())!;
    expect(next.y).toBeGreaterThan(0);
    expect(next.y + next.height).toBeLessThanOrEqual(page.viewportSize()!.height);

    // Hold the page at its first moment, when the second click of a double click arrives.
    await approve(ids[3]!).evaluate((b) => b.getAnimations().forEach((a) => { a.currentTime = 0; a.pause(); }));
    const clickNext = () => page.mouse.click(next.x + 10, next.y + 10);
    await clickNext();
    expect((await getRule(db, ids[3]!)).status).toBe("pending");
    await approve(ids[3]!).evaluate((b) => b.getAnimations().forEach((a) => a.finish()));
    await clickNext();
    await page.waitForURL(`**/?result=approved&rule=${ids[3]}`);
  });

  it("ignores the second click of a double click on Save, where Approve now is, on the Rule page", async () => {
    const rule = await createRule(db, { area: "Rules", sentence: "Gift cards expire." });
    await page.goto(`${base}/rules/${rule.id}`);
    await page.locator("summary", { hasText: "Ask about v1" }).click();
    await page.getByLabel("Your question").fill("When?");
    await page.getByRole("button", { name: "Save: Ask" }).click();
    await page.waitForURL(`**/rules/${rule.id}?result=question`);
    const approve = page.getByRole("button", { name: `Approve ${rule.id} v1` });
    await approve.evaluate((b) => b.getAnimations().forEach((a) => { a.currentTime = 0; a.pause(); }));
    const box = (await approve.boundingBox())!;
    await page.mouse.click(box.x + 10, box.y + 10);
    expect((await getRule(db, rule.id)).status).toBe("pending");
    await approve.evaluate((b) => b.getAnimations().forEach((a) => a.finish()));
    await approve.click();
    await page.waitForURL(`**/rules/${rule.id}?result=approved`);
  });

  it("opens an action with the keyboard, sends it and moves focus to the announced outcome", async () => {
    const rule = await createRule(db, { area: "Rules", sentence: "Gift cards expire." });
    await page.goto(base);
    await page.locator("summary", { hasText: "Archive" }).focus();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    await page.keyboard.type("Not wanted.");
    await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.waitForURL(`**/?result=archive&rule=${rule.id}`);
    const status = page.getByRole("status");
    expect(await status.textContent()).toContain(`${rule.id} is archived.`);
    expect(await status.evaluate((el) => el === document.activeElement)).toBe(true);
  });

  it("approves with the keyboard and moves focus to the announced outcome", async () => {
    const rule = await createRule(db, { area: "Rules", sentence: "Only a person approves a Rule." });
    await page.goto(`${base}/rules/${rule.id}`);

    const button = page.getByRole("button", { name: `Approve ${rule.id} v1` });
    const focused = () => button.evaluate((b) => b === document.activeElement);
    for (let i = 0; i < 5 && !(await focused()); i++) await page.keyboard.press("Tab");
    expect(await focused()).toBe(true);
    await page.keyboard.press("Enter");
    await page.waitForURL(`**/rules/${rule.id}?result=approved`);

    const status = page.getByRole("status");
    await expect(status.textContent()).resolves.toContain(`${rule.id} v1 is approved.`);
    expect(await status.evaluate((el) => el === document.activeElement)).toBe(true);
  });
});
