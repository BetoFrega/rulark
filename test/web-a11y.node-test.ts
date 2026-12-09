import { AxeBuilder } from "@axe-core/playwright";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { approveRule, createRule } from "../src/core/rules";
import type { Db } from "../src/db/client";
import { start } from "../src/entry/node";
import { databaseUrl } from "#test-env";
import { withTestDb } from "./db";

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

async function expectAccessible(path: string) {
  await page.goto(base + path);
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

describe("web app accessibility", () => {
  it("has no axe violations on the list, empty and with Rules", async () => {
    await expectAccessible("/");
    await createRule(db, { area: "Rules", sentence: "Only a person approves a Rule." });
    await approveRule(db, (await createRule(db, { area: "Checkout", sentence: "Totals include tax." })).id, "Beto");
    await expectAccessible("/");
  });

  it("has no axe violations on the Rule page in each state", async () => {
    const rule = await createRule(db, {
      area: "Rules",
      sentence: "Only a person approves a Rule.",
      examples: ["Given RULE-001 is pending, when the agent calls MCP, then no tool approves it."],
      reason: "Approval is the PO's decision.",
    });
    await expectAccessible(`/rules/${rule.id}`);
    await approveRule(db, rule.id, "Beto");
    await expectAccessible(`/rules/${rule.id}?result=approved`);
    await expectAccessible(`/rules/${rule.id}?result=nothing-to-approve`);
    await expectAccessible("/rules/RULE-999");
  });

  it("approves with the keyboard and moves focus to the announced outcome", async () => {
    const rule = await createRule(db, { area: "Rules", sentence: "Only a person approves a Rule." });
    await page.goto(`${base}/rules/${rule.id}`);

    const button = page.getByRole("button", { name: `Approve ${rule.id} v1` });
    for (let i = 0; i < 5 && !(await button.evaluate((b) => b === document.activeElement)); i++) await page.keyboard.press("Tab");
    await page.keyboard.press("Enter");
    await page.waitForURL(`**/rules/${rule.id}?result=approved`);

    const status = page.getByRole("status");
    await expect(status.textContent()).resolves.toContain(`${rule.id} v1 is approved.`);
    expect(await status.evaluate((el) => el === document.activeElement)).toBe(true);
  });
});
