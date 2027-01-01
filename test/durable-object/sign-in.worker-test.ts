import { env, exports } from "cloudflare:workers";
import { applyD1Migrations, runInDurableObject } from "cloudflare:test";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as shared from "../../src/db/shared-sqlite-schema";
import worker, { type D1Env, type Operator as OperatorEntrypoint } from "../../src/entry/d1-worker";
import { allow, Browser, origin, startAuthorization, stubGitHub, TestOAuthClient } from "../sign-in-client";

const bindings = env as unknown as D1Env & { MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
const db = drizzle(bindings.DB);

let account: { id: number; login: string };
let withinLimit: boolean;
// The events that the Worker logged. Every fault that it handles is one.
let logged: string[];
let sent: { to: string; text: string }[];

beforeEach(async () => {
  await applyD1Migrations(bindings.DB, bindings.MIGRATIONS);
  withinLimit = true;
  logged = [];
  sent = [];
  vi.spyOn(console, "error").mockImplementation((line: string) => void logged.push((JSON.parse(line) as { event: string }).event));
  vi.stubGlobal("fetch", stubGitHub(() => account, globalThis.fetch));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function answer(request: Request): Promise<Response> {
  const after: Promise<unknown>[] = [];
  const response = await worker.fetch(request, { ...bindings, EMAIL: { send: async (email) => void sent.push(email) }, EMAIL_FROM: "rulark@example.com", RATE_LIMIT_OPEN_ROUTES: { limit: async () => ({ success: withinLimit }) } }, { waitUntil: (work) => void after.push(work) });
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

test("a person deletes their account from the emailed link (RULARK-218 v2)", async () => {
  const dora = await signedIn("dora", 4);
  await dora.submit(await dora.open("/account/delete"));
  const link = new URL(/https:\S+/.exec(sent[0]!.text)![0]);
  const done = await dora.submit(await dora.open(link.pathname + link.search));
  expect(await done.text()).toContain("Your account was deleted.");
  expect(await db.select().from(shared.users).where(eq(shared.users.githubId, "4"))).toEqual([]);
  await dora.open("/account");
  expect(new URL(dora.url).pathname).toBe("/sign-in");
  expect(logged).toEqual(["account.deleted"]);
});

test("a request over the limit writes nothing", async () => {
  const before = await db.$count(shared.oauthClients);
  withinLimit = false;
  const refused = await answer(new Request(`${origin}/api/auth/oauth2/register`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(new TestOAuthClient().clientMetadata) }));
  expect(refused.status).toBe(429);
  expect(await db.$count(shared.oauthClients)).toBe(before);
});

test("the operator deletes a blocked space at once, by its id and name, and its prefix stays reserved (RULARK-058)", async () => {
  const ana = await withAgent("ana", 1, "SHOP");
  const [space] = await db.update(shared.spaces).set({ blockedAt: new Date() }).where(eq(shared.spaces.name, "ana's space")).returning();
  const { Operator } = exports as unknown as { Operator: Pick<OperatorEntrypoint, "deleteSpace"> };
  expect(await Operator.deleteSpace(space!.id, "Another name")).toBe(false);
  expect(await db.select({ deletesAt: shared.spaces.deletesAt }).from(shared.spaces).where(eq(shared.spaces.id, space!.id))).toEqual([{ deletesAt: null }]);
  expect(await Operator.deleteSpace(space!.id, "ana's space")).toBe(true);
  expect(await db.select().from(shared.spaces).where(eq(shared.spaces.id, space!.id))).toEqual([]);
  const tables = await runInDurableObject(bindings.SPACE.getByName(String(space!.id)) as never, (_object, state) => state.storage.sql.exec("select name from sqlite_master where name = 'products'").toArray());
  expect(tables).toEqual([]);
  expect(await (await ana.browser.open("/")).text()).not.toContain("ana's space");
  await ana.browser.open("/spaces", form({ name: "Second" }));
  expect(await (await ana.browser.open("/products", form({ name: "Shop", prefix: "SHOP" }))).text()).toContain("The prefix SHOP is taken");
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
