import { env } from "cloudflare:workers";
import { applyD1Migrations } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as shared from "../../src/db/shared-sqlite-schema";
import worker, { type D1Env } from "../../src/entry/d1-worker";
import { allow, Browser, origin, startAuthorization, stubGitHub, TestOAuthClient } from "../sign-in-client";

const bindings = env as unknown as D1Env & { MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
const db = drizzle(bindings.DB);

let account: { id: number; login: string };
let withinLimit: boolean;
// The events that the Worker logged. Every fault that it handles is one.
let logged: string[];

beforeEach(async () => {
  await applyD1Migrations(bindings.DB, bindings.MIGRATIONS);
  withinLimit = true;
  logged = [];
  vi.spyOn(console, "error").mockImplementation((line: string) => void logged.push((JSON.parse(line) as { event: string }).event));
  vi.stubGlobal("fetch", stubGitHub(() => account, globalThis.fetch));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function answer(request: Request): Promise<Response> {
  const after: Promise<unknown>[] = [];
  const response = await worker.fetch(request, { ...bindings, RATE_LIMIT_OPEN_ROUTES: { limit: async () => ({ success: withinLimit }) } }, { waitUntil: (work) => void after.push(work) });
  await Promise.all(after);
  return response;
}

const form = (fields: Record<string, string>) => ({ method: "POST", headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });

async function signedIn(login: string, id: number): Promise<Browser> {
  account = { id, login };
  const browser = new Browser(answer);
  await browser.submit(await browser.open("/sign-in"));
  return browser;
}

// Someone with a space, a product in it and an agent.
async function withAgent(login: string, id: number, prefix: string) {
  const browser = await signedIn(login, id);
  await browser.open("/spaces", form({ name: `${login}'s space` }));
  await browser.open("/products", form({ name: "Shop", prefix }));
  const provider = new TestOAuthClient();
  const { page, transport } = await startAuthorization(browser, provider);
  return { browser, provider, agent: await allow(browser, page, provider, transport) };
}

test("a person signs in, creates a space, and their agent writes a Rule there that the person reads", async () => {
  const { browser, provider, agent } = await withAgent("ana", 1, "SHOP");
  const created = await agent.callTool({ name: "create_rule", arguments: { product: "SHOP", area: "Checkout", sentence: "Refunds take 5 days." } });
  expect(created.structuredContent).toMatchObject({ id: "SHOP-001" });
  // A space has a key only when its text is encrypted.
  expect(await db.select({ textKey: shared.spaces.textKey }).from(shared.spaces).where(eq(shared.spaces.name, "ana's space"))).toEqual([{ textKey: expect.any(String) }]);
  expect(await (await browser.open("/rules/SHOP-001")).text()).toContain("Refunds take 5 days.");
  expect(await (await browser.open("/account/data.json")).json()).toMatchObject({ profile: { githubLogin: "ana" }, agents: [{ name: "Test Agent" }], spaces: [{ activity: [{ rule: "SHOP-001" }] }] });

  // Another person of the same Rulark reaches none of it.
  const bruno = await withAgent("bruno", 2, "MAIL");
  expect((await bruno.browser.open("/rules/SHOP-001")).status).toBe(404);
  expect(JSON.stringify((await bruno.agent.callTool({ name: "get_rule", arguments: { id: "SHOP-001" } })).content)).toContain("SHOP-001 does not exist.");

  const refreshed = await answer(
    new Request(`${origin}/api/auth/oauth2/token`, form({ grant_type: "refresh_token", refresh_token: provider.tokens()!.refresh_token!, client_id: provider.clientInformation()!.client_id, resource: `${origin}/mcp` })),
  );
  expect({ status: refreshed.status, body: await refreshed.json() }).toMatchObject({ status: 200, body: { access_token: expect.any(String), refresh_token: expect.any(String) } });

  await browser.submit(await browser.open("/agents"));
  await expect(agent.callTool({ name: "list_products", arguments: {} })).rejects.toThrow();

  await browser.open("/sign-out", form({}));
  await browser.open("/rules/SHOP-001");
  expect(new URL(browser.url).pathname).toBe("/sign-in");
  expect(logged).toEqual([]);
});

test("refuses an account off the allowlist, and keeps nothing about it", async () => {
  const stranger = await signedIn("stranger", 3);
  expect(await (await stranger.open("/")).text()).toContain("Sign in");
  expect(await db.select().from(shared.users).where(eq(shared.users.githubId, "3"))).toEqual([]);
});

test("a request over the limit writes nothing", async () => {
  const before = await db.$count(shared.oauthClients);
  withinLimit = false;
  const refused = await answer(new Request(`${origin}/api/auth/oauth2/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(new TestOAuthClient().clientMetadata) }));
  expect(refused.status).toBe(429);
  expect(await db.$count(shared.oauthClients)).toBe(before);
});

test("the daily run erases the spaces that are due and the sessions that expired", async () => {
  const ana = await signedIn("ana", 1);
  await ana.open("/spaces", form({ name: "Due" }));
  const past = new Date(Date.now() - 1000);
  await db.update(shared.spaces).set({ deletesAt: past }).where(eq(shared.spaces.name, "Due"));
  await db.update(shared.sessions).set({ expiresAt: past });
  await worker.scheduled({}, bindings);
  expect(await db.select().from(shared.spaces).where(eq(shared.spaces.name, "Due"))).toEqual([]);
  expect(await db.select().from(shared.sessions)).toEqual([]);
  expect(logged).toEqual(["space.erased"]);
});

test("the daily run cancels an idle agent's permission and erases a registration nobody authorized (RULARK-299 v1, RULARK-301 v1)", async () => {
  const { agent } = await withAgent("ana", 1, "IDLE");
  await agent.callTool({ name: "list_products", arguments: {} });
  await startAuthorization(await signedIn("ana", 1), new TestOAuthClient());
  const clients = async () => (await db.select().from(shared.oauthClients)).length;
  const registered = await clients();

  vi.setSystemTime(new Date(Date.now() + 91 * 86_400_000));
  await worker.scheduled({}, bindings);
  vi.useRealTimers();

  expect(logged).toEqual([]);
  expect(await db.select().from(shared.agentUses)).toEqual([]);
  expect(await db.select().from(shared.oauthConsents)).toEqual([]);
  expect(await clients()).toBe(registered - 1);
});
