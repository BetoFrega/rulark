import { env } from "cloudflare:workers";
import { applyD1Migrations, runInDurableObject } from "cloudflare:test";
import type { DurableObjectNamespace, DurableObjectStub } from "@cloudflare/workers-types";
import { desc, eq, ne } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { d1Store } from "../../src/d1-spaces";
import { blockSql } from "../../src/core/block-sql";
import { calls } from "../../src/core/space-actions";
import * as shared from "../../src/db/shared-sqlite-schema";
import worker, { type D1Env } from "../../src/entry/d1-worker";
import { LIMITS } from "../../src/admission";
import { limitByPerson } from "../../src/entry/person-limit";
import { firstAskOf } from "../../src/web/first-ask";
import { allow, Browser, origin, startAuthorization, stubGitHub, TestOAuthClient } from "../sign-in-client";

// Between the Worker, near the person, and D1 and the objects, in the United States, each call costs 120 to 150 ms (ADR 0010).
const bindings = env as unknown as D1Env & { MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
const db = drizzle(bindings.DB);

let trips: string[];
let account: { id: number; login: string };

const traced: D1Env = {
  ...bindings,
  RATE_LIMIT_OPEN_ROUTES: { limit: async () => ({ success: true }) },
  // Only the count that the Worker asks for itself, apart from the one of the page.
  PERSON_LIMIT: {
    idFromName: (name: string) => name,
    get: () => {
      trips.push("limit");
      return { fetch: async () => new Response("0") };
    },
  },
  DB: new Proxy(bindings.DB, {
    get: (target, name) => {
      const value = Reflect.get(target, name) as unknown;
      if (typeof value !== "function") return value;
      return (...args: unknown[]) => {
        trips.push(`D1: ${String(args[0])}`);
        return (value as (...args: unknown[]) => unknown).apply(target, args);
      };
    },
  }),
  SPACE: {
    getByName: (space, options) =>
      new Proxy(bindings.SPACE.getByName(space, options), {
        get: (target, name) => (...args: unknown[]) => {
          trips.push(`space ${space}: ${String(name)}`);
          return (target as unknown as Record<string | symbol, (...args: unknown[]) => unknown>)[name]!(...args);
        },
      }),
  },
};

beforeEach(async () => {
  await applyD1Migrations(bindings.DB, bindings.MIGRATIONS);
  trips = [];
  vi.stubGlobal("fetch", stubGitHub(() => account, globalThis.fetch));
});
afterEach(() => vi.unstubAllGlobals());

async function answer(request: Request): Promise<Response> {
  const after: Promise<unknown>[] = [];
  const response = await worker.fetch(request, traced, { waitUntil: (work) => void after.push(work) });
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

async function withSpace(browser: Browser, name: string, prefix: string): Promise<number> {
  await browser.open("/spaces", form({ name }));
  await browser.open("/products", form({ name: "Shop", prefix }));
  const [space] = await db.select({ id: shared.spaces.id }).from(shared.spaces).where(eq(shared.spaces.name, name));
  return space!.id;
}

// The page, and the trips it took.
async function opened(browser: Browser, path: string) {
  trips = [];
  const page = await browser.open(path);
  return { status: page.status, text: await page.text(), trips };
}

test("a page of Rules takes one trip, whichever space it shows", async () => {
  const ana = await signedIn("ana", 1);
  const acme = await withSpace(ana, "Acme", "ACM");
  const globex = await withSpace(ana, "Globex", "GLX");

  const list = await opened(ana, "/");
  expect(list.text).toContain("Globex");
  expect(list.trips).toEqual([`space ${globex}: openPage`]);

  // The space chosen last is not the one that has the product.
  const other = await opened(ana, "/?product=ACM");
  expect(other.trips).toEqual([`space ${globex}: openPage`]);
  expect((await opened(ana, "/")).trips).toEqual([`space ${acme}: openPage`]);

  ana.cookies.delete("rulark_space");
  expect((await opened(ana, "/")).trips).toEqual(["space door: openPage"]);

  // What the page asks besides is one more trip each, with no query on the way.
  const members = await opened(ana, `/settings/members?space=${acme}`);
  expect(members.status).toBe(200);
  expect(members.trips).toEqual([`space ${acme}: openPage`, `space ${acme}: enter`]);
  expect((await opened(ana, "/settings/products/glx")).trips).toEqual([`space ${acme}: openPage`, `space ${globex}: enter`]);
});

test("a form takes two trips, and its page one", async () => {
  const ana = await signedIn("ana", 1);
  const space = await withSpace(ana, "Hooli", "HOO");
  trips = [];
  await ana.open("/preferences", form({ theme: "dark" }));
  expect(trips.slice(0, 2)).toEqual([`space ${space}: openPage`, expect.stringContaining("update \"users\"")]);
  trips = [];
  const renamed = await ana.open(`/spaces/${space}/name`, form({ name: "Hooli XYZ" }));
  expect(await renamed.text()).toContain("Hooli XYZ");
  expect(trips.slice(0, 2)).toEqual([`space ${space}: openPage`, `space ${space}: enter`]);
});

test("a form that changed something reads it again", async () => {
  const ana = await signedIn("ana", 1);
  const space = await withSpace(ana, "Before", "BEF");
  const [session] = await db.select({ token: shared.sessions.token, userId: shared.sessions.userId }).from(shared.sessions).orderBy(desc(shared.sessions.createdAt)).limit(1);
  const { store } = d1Store(traced, { preferred: space, counted: false }, true);
  await store.auth({}).findOne({ model: "session", where: [{ field: "token", value: session!.token }], join: { user: true } } as never);
  const reach = store.reachesOf({ login: "ana", userId: session!.userId }, { preferred: space })("web");
  const nameNow = async () => (await reach.spaces.list()).find(({ id }) => id === space)?.name;
  trips = [];
  expect(await nameNow()).toBe("Before");
  expect(trips).toEqual([]);
  await reach.spaces.rename(space, "After");
  expect(await nameNow()).toBe("After");
});

test("an agent's call takes two trips besides the count of its person, and reaches only the spaces that were ticked", async () => {
  const ana = await signedIn("ana", 1);
  const other = await withSpace(ana, "Closed", "CLO");
  const space = await withSpace(ana, "Open", "OPN");
  const provider = new TestOAuthClient();
  const { page, transport } = await startAuthorization(ana, provider);
  const agent = await allow(ana, page, provider, transport);
  const [user] = await db.select({ id: shared.users.id }).from(shared.users).where(eq(shared.users.githubId, "1"));
  await db.delete(shared.agentSpaces).where(ne(shared.agentSpaces.spaceId, space));

  const call = async (name: string, args: object) => {
    trips = [];
    return agent.callTool({ name, arguments: args as Record<string, unknown> });
  };
  const rule = { request: "asked", area: "Checkout", sentence: "Refunds take 5 days." };
  expect((await call("create_rule", { ...rule, product: "OPN" })).structuredContent).toMatchObject({ id: "OPN-001" });
  expect((await call("get_rule", { id: "OPN-001" })).structuredContent).toMatchObject({ id: "OPN-001" });
  expect(trips).toEqual(["space door: openAgent", "limit", `space ${space}: enter`]);
  expect((await call("create_rule", { ...rule, product: "CLO" })).isError).toBe(true);
  expect(trips).not.toContain(`space ${other}: enter`);

  // What the agent is told. Each refusal reads the same one trip.
  const refusal = async () => {
    trips = [];
    const response = await answer(new Request(`${origin}/mcp`, { method: "POST", headers: { authorization: `Bearer ${provider.tokens()!.access_token}`, "content-type": "application/json", accept: "application/json, text/event-stream" }, body: "{}" }));
    expect(trips.slice(0, 1)).toEqual(["space door: openAgent"]);
    return `${response.status} ${await response.text()}`;
  };
  await db.update(shared.users).set({ blockedAt: new Date() }).where(eq(shared.users.id, user!.id));
  expect(await refusal()).toContain("403 The operator of this Rulark blocked your account");
  await db.update(shared.users).set({ blockedAt: null }).where(eq(shared.users.id, user!.id));
  // Authorized again after this token was issued.
  await db.update(shared.oauthConsents).set({ createdAt: new Date(Date.now() + 60_000) });
  expect(await refusal()).toContain("401 This agent's access was canceled");
  await db.update(shared.oauthConsents).set({ createdAt: new Date(0) });
  await db.delete(shared.agentSpaces);
  expect(await refusal()).toContain("401 This agent reaches no space");
  // The last refusal forgot the agent.
  expect(await refusal()).toContain("401 This agent's access was canceled");
});

test("a space that fails is reported as the page's fault, not as one of the sign-in", async () => {
  const ana = await signedIn("ana", 1);
  const space = await withSpace(ana, "Broken", "BRK");
  await runInDurableObject(bindings.SPACE.getByName(String(space)) as unknown as DurableObjectStub, (_object, state) => void state.storage.sql.exec("alter table products rename to lost"));
  const logged: string[] = [];
  const log = vi.spyOn(console, "error").mockImplementation((line: string) => void logged.push((JSON.parse(line) as { event: string }).event));

  expect((await opened(ana, "/")).status).toBe(500);

  log.mockRestore();
  expect(logged).toEqual(["web.request_failed"]);
});

test("a session that ended, a blocked person and a blocked space are refused on the next page", async () => {
  const bruno = await signedIn("bruno", 2);
  const space = await withSpace(bruno, "Initech", "INI");
  const shown = "Initech";
  expect((await opened(bruno, "/")).text).toContain(shown);

  // As the operator's command does (RULARK-034, RULARK-035).
  const run = async (...asked: Parameters<typeof blockSql>) => (await bindings.DB.prepare(blockSql(...asked)).all()).results;
  expect(await run("space", "ini", true)).toEqual([{ name: "Initech" }]);
  expect((await opened(bruno, "/")).text).toContain("blocked the space Initech");
  expect(await run("space", String(space), false)).toEqual([{ name: "Initech" }]);
  expect(await run("space", "nope", true)).toEqual([]);

  expect(await run("person", "Bruno", true)).toEqual([{ name: "bruno" }]);
  const refused = await opened(bruno, "/");
  expect(refused.status).toBe(403);
  expect(refused.text).not.toContain(shown);
  await run("person", "bruno", false);
  expect(() => blockSql("person", "x' or 1=1 --", true)).toThrow("neither a GitHub login");

  // An expired session gets nothing out of the object either.
  const [{ token } = { token: "" }] = await db.select({ token: shared.sessions.token }).from(shared.sessions).innerJoin(shared.users, eq(shared.users.id, shared.sessions.userId)).where(eq(shared.users.githubId, "2"));
  await db.update(shared.sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(shared.sessions.token, token));
  const nothing = await bindings.SPACE.getByName(String(space)).openPage(token, { preferred: space, counted: false, act: { prefix: undefined, call: { name: "overview", args: [] } as never } });
  expect(nothing).toMatchObject({ spaces: [] });
  expect(nothing.outcome).toBeUndefined();
  await opened(bruno, "/");
  expect(new URL(bruno.url).pathname).toBe("/sign-in");
});

test("a person taken out of the space they saw last gets the page of the one they are still in", async () => {
  const ana = await signedIn("ana", 1);
  await withSpace(ana, "Kept", "KPT");
  const [{ id } = { id: "" }] = await db.select({ id: shared.users.id }).from(shared.users).where(eq(shared.users.githubId, "1"));
  // The directory still lists a space whose object does not have the person.
  const [left] = await db.insert(shared.spaces).values({ name: "Umbrella" }).returning({ id: shared.spaces.id });
  await db.insert(shared.spaceMembers).values({ spaceId: left!.id, userId: id });
  ana.cookies.set("rulark_space", String(left!.id));

  const page = await opened(ana, "/");

  expect(page.status).toBe(200);
  expect(page.text).not.toContain("Umbrella");
  expect(page.text).toContain("Kept");
});

test("RULARK-033 v4: a page past the limit of its person reads no Rule, and signing out still works", async () => {
  const carla = await signedIn("carla", 4);
  const space = await withSpace(carla, "Hidden", "HID");
  const [user] = await db.select({ id: shared.users.id }).from(shared.users).where(eq(shared.users.githubId, "4"));
  const [session] = await db.select({ token: shared.sessions.token }).from(shared.sessions).where(eq(shared.sessions.userId, user!.id));
  const count = limitByPerson(bindings.PERSON_LIMIT);
  const ask = { preferred: space, counted: true, act: { prefix: undefined, call: calls.overview() } };
  const openPage = () => bindings.SPACE.getByName(String(space)).openPage(session!.token, ask);

  const limit = (bindings.PERSON_LIMIT as unknown as DurableObjectNamespace).getByName(user!.id) as unknown as DurableObjectStub;
  const accepted = () => runInDurableObject(limit, async (_object, state) => (await state.storage.get<number[]>("accepted"))!.length);

  const before = await accepted();
  expect((await opened(carla, "/")).trips).toEqual([`space ${space}: openPage`]);
  expect(await accepted()).toBe(before + 1);
  while ((await accepted()) < LIMITS.web - 1) await count(user!.id, "web");
  expect(await openPage()).toMatchObject({ wait: 0, outcome: { answer: expect.anything() } });

  const refused = await openPage();
  expect(refused.wait).toBeGreaterThan(0);
  expect(refused.outcome).toBeUndefined();
  const page = await opened(carla, "/");
  expect(page.status).toBe(429);
  expect(page.trips).toEqual([`space ${space}: openPage`]);

  expect(firstAskOf(new Request(`${origin}/sign-out`, { method: "POST" }))).toMatchObject({ counted: false });
  await carla.open("/sign-out", form({}));
  await opened(carla, "/");
  expect(new URL(carla.url).pathname).toBe("/sign-in");
});
