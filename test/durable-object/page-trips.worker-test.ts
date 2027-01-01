import { env } from "cloudflare:workers";
import { applyD1Migrations, runInDurableObject } from "cloudflare:test";
import type { DurableObjectStub } from "@cloudflare/workers-types";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { blockSql } from "../../src/core/block-sql";
import * as shared from "../../src/db/shared-sqlite-schema";
import worker, { type D1Env } from "../../src/entry/d1-worker";
import { Browser, origin, stubGitHub } from "../sign-in-client";

// Between the Worker, near the person, and D1 and the objects, in the United States, each call costs 120 to 150 ms (ADR 0010).
const bindings = env as unknown as D1Env & { MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
const db = drizzle(bindings.DB);

let trips: string[];
let account: { id: number; login: string };

const traced: D1Env = {
  ...bindings,
  RATE_LIMIT_OPEN_ROUTES: { limit: async () => ({ success: true }) },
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
  const nothing = await bindings.SPACE.getByName(String(space)).openPage(token, { preferred: space, act: { prefix: undefined, call: { name: "overview", args: [] } as never } });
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
