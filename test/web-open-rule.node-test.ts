import { AxeBuilder } from "@axe-core/playwright";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { SpaceDb } from "../src/core/texts";
import { start } from "../src/entry/node";
import { databaseUrl } from "#test-env";
import { changeRule, createRule } from "./core";
import { connect, send } from "./ci";
import { approvePending, withTestDb } from "./db";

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

  it("does not let a second tap approve a Rule that just came (RULARK-304 v1)", async () => {
    await row(2).click();
    await opened(2);
    expect(await page.locator(".bar button").first().evaluate((button) => getComputedStyle(button).animationName)).toBe("arm");
  });

  it("keeps each row's text when the Rule has a row in two groups", async () => {
    await approvePending(db, rule(2));
    await changeRule(db, rule(2), { sentence: "Waits now.", changeReason: "New." });
    await page.reload();
    await row(2).first().click();
    await opened(2);
    expect(await row(2).allTextContents()).toEqual([expect.stringContaining("Waits now."), expect.stringContaining("Sentence number 2.")]);
  });

  it("keeps the address of the Rule opened while a search was under way", async () => {
    await page.getByRole("searchbox").fill("number");
    await row(8).click();
    await opened(8);
    await expect.poll(() => new URL(page.url()).search).toBe("?q=number");
    expect(new URL(page.url()).pathname).toBe(`/rules/${rule(8)}`);
  });

  it("shows the list of the address after Back past a search", async () => {
    await row(2).click();
    await opened(2);
    await page.getByRole("searchbox").fill("number 2.");
    await expect.poll(() => page.locator("#index a.row").count()).toBe(1);
    await page.goBack();
    await opened(1);
    await expect.poll(() => page.locator("#index a.row").count()).toBe(30);
    expect(await samePage()).toBe(true);
    expect(await page.getByRole("searchbox").inputValue()).toBe("");
  });

  it("offers Skip to the Rule once one is open beside the list (RULARK-170 v1)", async () => {
    await page.goto(base);
    await row(2).click();
    await opened(2);
    expect(await page.locator("a.skip").count()).toBe(1);
  });

  it("opens a Rule with the keyboard, goes on from the Rule, and takes one Back to return", async () => {
    await row(2).focus();
    await page.keyboard.press("Enter");
    await opened(2);
    await page.locator("a.next").focus();
    await page.keyboard.press("Enter");
    await opened(3);
    expect(await page.locator("#rule").evaluate((element) => element === document.activeElement)).toBe(true);
    await row(3).click();
    await page.goBack();
    await opened(2);
  });

  it("archives a Rule picked after opening it showed its new text (RULARK-294 v1)", async () => {
    await changeRule(db, rule(2), { sentence: "Rewritten since the list was loaded." });
    await row(2).click();
    await opened(2);
    await page.locator(`#index input[name=id][value="${rule(2)}"]`).check();
    await page.locator("#archive-reason").fill("Not needed.");
    await page.getByRole("button", { name: "Archive selected" }).click();
    await page.getByRole("status").filter({ hasText: "1 Rule is archived" }).waitFor();
  });

  // Holds the answer for one Rule's page until released.
  const hold = async (n: number) => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(`**/rules/${rule(n)}`, async (route) => {
      await held;
      await route.continue().catch(() => {});
    });
    return release;
  };

  it("stays on the Rule shown when Forward comes before the Rule asked by Back", async () => {
    await row(2).click();
    await opened(2);
    const release = await hold(1);
    await page.goBack();
    await page.goForward();
    release();
    await page.waitForLoadState("networkidle");
    expect(await page.locator("#rule").getAttribute("data-rule")).toBe(rule(2));
    expect(await row(2).getAttribute("aria-current")).toBe("page");
    expect(new URL(page.url()).pathname).toBe(`/rules/${rule(2)}`);
  });

  it("keeps what was typed while the Rule was on its way", async () => {
    const release = await hold(8);
    await row(8).click();
    await page.getByRole("searchbox").fill("number 8.");
    await expect.poll(() => page.locator("#index a.row").count()).toBe(1);
    release();
    await opened(8);
    await expect.poll(() => new URL(page.url()).search).toBe("?q=number+8.");
    expect(await page.locator("#index a.row").count()).toBe(1);
  });

  it("does not put a change that waits under In effect", async () => {
    await approvePending(db, rule(2));
    await page.reload();
    await changeRule(db, rule(2), { sentence: "Waits now.", changeReason: "New." });
    await row(2).click();
    await opened(2);
    expect(await page.locator(".group.in-effect a.row").textContent()).toContain("Sentence number 2.");
    expect(await page.locator(".group.waiting a.row", { hasText: rule(2) }).textContent()).toContain("Waits now.");
  });

  it("archives a Rule picked again after it was opened with new text (RULARK-294 v1)", async () => {
    const box = page.locator(`#index input[name=id][value="${rule(2)}"]`);
    await box.check();
    // The reload restores the pick, which keeps the mark the list loaded with.
    await page.reload();
    await box.uncheck();
    await changeRule(db, rule(2), { sentence: "Rewritten since the list was loaded." });
    await row(2).click();
    await opened(2);
    await box.check();
    await box.uncheck();
    await box.check();
    await page.locator("#archive-reason").fill("Not needed.");
    await page.getByRole("button", { name: "Archive selected" }).click();
    await page.getByRole("status").filter({ hasText: "1 Rule is archived" }).waitFor();
  });

  it("returns with Forward to where the Rule was left", async () => {
    await page.setViewportSize({ width: 390, height: 300 });
    await page.goto(base);
    await row(2).click();
    await opened(2);
    await page.evaluate(() => scrollTo(0, 100));
    const left = await page.evaluate(() => scrollY);
    expect(left).toBeGreaterThan(0);
    await page.goBack();
    await row(2).waitFor();
    await page.goForward();
    await opened(2);
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(left);
  });

  it("keeps the search of the Rule shown when Forward comes before the Rule asked by Back", async () => {
    await row(2).click();
    await opened(2);
    await page.getByRole("searchbox").fill("number");
    await expect.poll(() => new URL(page.url()).search).toBe("?q=number");
    const release = await hold(1);
    await page.goBack();
    await page.goForward();
    release();
    await page.waitForLoadState("networkidle");
    expect(await page.getByRole("searchbox").inputValue()).toBe("number");
    expect(new URL(page.url()).search).toBe("?q=number");
  });

  it("archives a Rule picked before its text changed, opened, and picked again (RULARK-294 v1)", async () => {
    const box = page.locator(`#index input[name=id][value="${rule(2)}"]`);
    await box.check();
    await changeRule(db, rule(2), { sentence: "Rewritten since the list was loaded." });
    await row(2).click();
    await opened(2);
    await box.uncheck();
    await box.check();
    await page.locator("#archive-reason").fill("Not needed.");
    await page.getByRole("button", { name: "Archive selected" }).click();
    await page.getByRole("status").filter({ hasText: "1 Rule is archived" }).waitFor();
  });

  it("shows the marks of the Rule opened as they are now (RULARK-294 v1)", async () => {
    await approvePending(db, rule(2));
    await connect(db);
    await send(db, { pullRequests: [{ number: 12, mergedAt: "2026-12-20T10:00:00Z", description: `Implements ${rule(2)} v1` }] });
    await page.reload();
    await page.evaluate(() => Object.assign(window, { samePage: true }));
    const marks = page.locator(`.item:has(a.row[href="/rules/${rule(2)}"]) .marks`);
    expect(await marks.textContent()).not.toContain("Outdated");
    await changeRule(db, rule(2), { changeReason: "Faster.", sentence: "Changed since the list was loaded." });
    await approvePending(db, rule(2));
    await row(2).click();
    await opened(2);
    expect(await samePage()).toBe(true);
    await expect.poll(() => marks.textContent()).toContain("Outdated");
  });

  it("moves a Rule approved since the list was loaded to where it now is, once opened (RULARK-294 v1)", async () => {
    await approvePending(db, rule(2));
    await row(2).click();
    await opened(2);
    await expect.poll(() => page.locator(".group.waiting a.row", { hasText: rule(2) }).count()).toBe(0);
    expect(await page.locator(".group.in-effect a.row", { hasText: rule(2) }).getAttribute("aria-current")).toBe("page");
    expect(await samePage()).toBe(true);
  });

  it("shows the Rule of the address after a search, Forward and Back around an unfinished Back", async () => {
    await row(2).click();
    await opened(2);
    const releaseFirst = await hold(1);
    await page.goBack();
    await page.getByRole("searchbox").fill("number");
    await expect.poll(() => new URL(page.url()).search).toBe("?q=number");
    const releaseSecond = await hold(2);
    await page.goForward();
    await page.goBack();
    releaseFirst();
    releaseSecond();
    await opened(1);
  });

  it("keeps the focus on the row pressed when the Rule has a row in two groups (RULARK-294 v1)", async () => {
    await approvePending(db, rule(2));
    await changeRule(db, rule(2), { sentence: "Waits now.", changeReason: "New." });
    await page.reload();
    await page.locator(".group.in-effect a.row").press("Enter");
    await opened(2);
    expect(await page.evaluate(() => document.activeElement?.closest(".group")?.classList[1])).toBe("in-effect");
  });

  it("leaves the list and the focus where they are when a Rule opens from the start page (RULARK-294 v1)", async () => {
    await page.goto(base);
    await row(20).focus();
    const scrolled = await listScroll();
    expect(scrolled).toBeGreaterThan(0);
    await row(20).press("Enter");
    await opened(20);
    expect(await listScroll()).toBe(scrolled);
    expect(await row(20).evaluate((link) => link === document.activeElement)).toBe(true);
  });

  it("drops the search typed after Back when Forward comes before the Rule asked by Back", async () => {
    await row(2).click();
    await opened(2);
    const release = await hold(1);
    await page.goBack();
    // The search never gets an answer unless the page lets it go.
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    await page.route(/q=number/, async (route) => {
      await answered;
      await route.continue().catch(() => {});
    });
    const asked = page.waitForRequest(/q=number/);
    await page.getByRole("searchbox").fill("number");
    await asked;
    await page.goForward();
    answer();
    release();
    await page.waitForLoadState("networkidle");
    expect(await page.getByRole("searchbox").inputValue()).toBe("");
    expect(new URL(page.url()).search).toBe("");
  });

  it("puts a wide screen's Rule back where it was scrolled, with Back", async () => {
    await changeRule(db, rule(1), { reason: "Long enough to scroll. ".repeat(300) });
    await page.reload();
    await page.evaluate(() => Object.assign(window, { samePage: true }));
    const pane = page.locator("#rule");
    const top = () => pane.evaluate((read) => read.scrollTop);
    await pane.evaluate((read) => (read.scrollTop = 80));
    const left = await top();
    expect(left).toBeGreaterThan(0);
    await row(2).click();
    await opened(2);
    await page.goBack();
    await opened(1);
    await expect.poll(top).toBe(left);
  });

  it("gives the Rule that Back shows the search typed while it was on its way", async () => {
    await row(2).click();
    await opened(2);
    const release = await hold(1);
    await page.goBack();
    await page.getByRole("searchbox").fill("number");
    await expect.poll(() => new URL(page.url()).search).toBe("?q=number");
    release();
    await opened(1);
    await expect.poll(() => page.locator("a.next").getAttribute("href")).toContain("q=number");
  });
});
