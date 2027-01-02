import { env } from "cloudflare:workers";
import { applyD1Migrations } from "cloudflare:test";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import worker from "../../src/cloud/d1-worker";
import type { D1Env } from "../../src/entry/d1-worker";
import { allow, Browser, origin, startAuthorization, stubGitHub, TestOAuthClient } from "../sign-in-client";

const bindings = env as unknown as D1Env & { MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
let sent: { to: string; subject: string; text: string }[] = [];
const withEmail = { ...bindings, EMAIL: { send: async (email: (typeof sent)[number]) => void sent.push(email) }, EMAIL_FROM: "rulark@example.com", RATE_LIMIT_OPEN_ROUTES: { limit: async () => ({ success: true }) } };

beforeAll(() => applyD1Migrations(bindings.DB, bindings.MIGRATIONS));
afterEach(() => vi.unstubAllGlobals());

async function answer(request: Request): Promise<Response> {
  const after: Promise<unknown>[] = [];
  const response = await worker.fetch(request, withEmail, { waitUntil: (work) => void after.push(work) });
  await Promise.all(after);
  return response;
}
const form = (fields: Record<string, string>) => ({ method: "POST", headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });
const daily = async () => {
  sent = [];
  await worker.scheduled({}, withEmail);
  return sent;
};

test("the daily run emails who can approve what waits for them, every day (RULARK-332, 333, 334)", async () => {
  vi.stubGlobal("fetch", stubGitHub(() => ({ id: 1, login: "ana" }), globalThis.fetch));
  const browser = new Browser(answer);
  await browser.submit(await browser.open("/sign-in"));
  await browser.open("/email/accept", form({ next: "/" }));
  await browser.open("/spaces", form({ name: "Acme" }));
  await browser.open("/products", form({ name: "Shop", prefix: "SHOP" }));
  const provider = new TestOAuthClient();
  const { page, transport } = await startAuthorization(browser, provider);
  const agent = await allow(browser, page, provider, transport);
  const write = (sentence: string) => agent.callTool({ name: "create_rule", arguments: { product: "SHOP", area: "Checkout", sentence, request: "asked" } });

  expect(await daily()).toEqual([]);
  await write("Refunds take 5 days.");
  await write("A cart keeps its items for a week.");
  const [email, ...more] = await daily();
  expect(more).toEqual([]);
  expect(email).toMatchObject({ to: "ana@example.com", subject: "2 Rule versions wait for your approval" });
  expect(email!.text).toContain("- Acme · Shop · Checkout: 2, oldest less than a day");
  expect(email!.text).toContain("/preferences");
  expect(email!.text).not.toMatch(/Refunds|cart/i);
  // Again the next day, while they wait.
  expect((await daily()).map((e) => e.subject)).toEqual(["2 Rule versions wait for your approval"]);

  await agent.callTool({ name: "set_refinement", arguments: { id: "SHOP-002", marked: true, request: "asked" } });
  expect((await daily()).map((e) => e.subject)).toEqual(["1 Rule version waits for your approval"]);

  expect(await (await browser.open("/preferences")).text()).toContain('name="dailyEmail"');
  await browser.open("/preferences", form({ dailyEmail: "off" }));
  expect(await daily()).toEqual([]);
});
