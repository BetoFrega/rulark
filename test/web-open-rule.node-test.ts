import { AxeBuilder } from "@axe-core/playwright";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SpaceDb } from "../src/core/texts";
import { start } from "../src/entry/node";
import { databaseUrl } from "#test-env";
import { withTestDb } from "./db";
import { changeRule, createRule } from "./core";

// RULARK-294, in a real browser: it is the page's script that opens a Rule.
let browser: Browser;
let page: Page;
let base: string;
let stop: () => Promise<void>;
let db: SpaceDb;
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

const rule = (n: number) => `SHOP-0${String(n).padStart(2, "0")}`;

beforeEach(async () => {
  ({ db, close } = await withTestDb());
  for (let i = 1; i <= 30; i++) await createRule(db, { product: "SHOP", area: "Checkout", sentence: `Sentence number ${i}.` });
  page = await (await browser.newContext({ viewport: { width: 1200, height: 700 } })).newPage();
  await page.goto(`${base}/rules/${rule(1)}`);
  // Gone if the browser loads a page again.
  await page.evaluate(() => Object.assign(window, { samePage: true }));
});
afterEach(async () => {
  await page.context().close();
  await close();
});

const samePage = () => page.evaluate(() => "samePage" in window);
const listScroll = () => page.locator("#index").evaluate((list) => list.scrollTop);
const row = (n: number) => page.locator("#index a.row", { hasText: rule(n) });
const opened = (n: number) => page.locator(`#rule[data-rule="${rule(n)}"]`).waitFor();

describe("opening another Rule", () => {
  it("changes the Rule and the address, marks the row and leaves the list where it is", async () => {
    await page.locator("#index").evaluate((list) => (list.scrollTop = 300));
    await row(8).click();
    await opened(8);
    expect(await samePage()).toBe(true);
    expect(new URL(page.url()).pathname).toBe(`/rules/${rule(8)}`);
    expect(await listScroll()).toBe(300);
    expect(await row(8).getAttribute("aria-current")).toBe("page");
    expect(await page.title()).toContain("Sentence number 8.");
    await page.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
    const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
    expect(violations.map((v) => v.id)).toEqual([]);
  });

  it("goes back to the Rule before with the browser, without loading the page", async () => {
    await row(2).click();
    await opened(2);
    await page.goBack();
    await opened(1);
    expect(await samePage()).toBe(true);
    expect(new URL(page.url()).pathname).toBe(`/rules/${rule(1)}`);
    expect(await row(1).getAttribute("aria-current")).toBe("page");
  });

  it("shows the text the Rule has now", async () => {
    await changeRule(db, rule(2), { sentence: "Rewritten since the list was loaded." });
    await row(2).click();
    await opened(2);
    expect(await page.locator("#rule h1").textContent()).toBe("Rewritten since the list was loaded.");
    expect(await row(2).textContent()).toContain("Rewritten since the list was loaded.");
  });

  it("scrolls the list to the next Rule's row, with Next Rule", async () => {
    await row(2).click();
    await opened(2);
    await page.locator("#index").evaluate((list) => (list.scrollTop = list.scrollHeight));
    await page.locator("a.next").click();
    await opened(3);
    expect(await samePage()).toBe(true);
    expect(await row(3).isVisible()).toBe(true);
    expect(await row(3).evaluate((element) => element.getBoundingClientRect().top >= document.querySelector("#index")!.getBoundingClientRect().top)).toBe(true);
  });

  it("keeps the forms of the opened Rule working", async () => {
    await row(2).click();
    await opened(2);
    await page.locator("#rule ~ .bar .action summary, #rule .action summary").first().click();
    await page.locator(".action textarea").first().fill("Is this right?");
    await page.locator(".action [data-cancel]").first().click();
    expect(await page.locator(".action textarea").first().isVisible()).toBe(false);
  });

  it("shows on a narrow screen the Rule in place of the list, and the list again with Back", async () => {
    await page.setViewportSize({ width: 390, height: 700 });
    await page.goto(base);
    await page.evaluate(() => Object.assign(window, { samePage: true }));
    await row(20).scrollIntoViewIfNeeded();
    const scrolled = await page.evaluate(() => scrollY);
    await row(20).click();
    await opened(20);
    expect(await page.locator("#index").isVisible()).toBe(false);
    await page.goBack();
    await row(20).waitFor();
    expect(await samePage()).toBe(true);
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(scrolled);
  });
});
