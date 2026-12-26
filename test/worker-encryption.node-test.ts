import { sql } from "drizzle-orm";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerProduct } from "../src/core/products";

import { reachOf } from "../src/core/spaces";
import type { SpaceDb } from "../src/core/texts";
import entry, { type Env } from "../src/entry/worker";
import { databaseUrl } from "#test-env";
import { inReadableSpace, newSpace, withTestDb } from "./db";
import { createRule } from "./core";

// Node only: Vitest does not give pg its Workers socket, and the entry opens its own connections.
const origin = "https://rulark.test";
const masterKey = "test-master-key-not-for-production";
const env: Env = {
  HYPERDRIVE: { connectionString: databaseUrl() },
  RATE_LIMIT_OPEN_ROUTES: { limit: async () => ({ success: true }) },
  BETTER_AUTH_URL: origin,
  BETTER_AUTH_SECRET: "test-secret-not-for-production-0123456789abcdef",
  GITHUB_CLIENT_ID: "id",
  GITHUB_CLIENT_SECRET: "secret",
  ALLOWED_GITHUB_IDS: "1",
  RULARK_MASTER_KEY: masterKey,
};

let worker = entry;
let db: SpaceDb;
let close: () => Promise<void>;
let logged: () => object[];
beforeEach(async () => {
  ({ db, close } = await withTestDb());
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  logged = () => log.mock.calls.map(([line]) => JSON.parse(String(line)) as object);
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await close();
});

// Waits for what the Worker does after the response too.
async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const after: Promise<unknown>[] = [];
  const response = await worker.fetch(new Request(origin + path, { redirect: "manual", ...init }), env, { waitUntil: (promise) => void after.push(promise) });
  await Promise.all(after);
  return response;
}

const cookies = (response: Response) => response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");

// Signs in as a member of the first space and answers their cookies.
async function signIn(): Promise<string> {
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const { pathname } = new URL(new Request(input).url);
    if (pathname === "/login/oauth/access_token") return Response.json({ access_token: "gho_test", token_type: "bearer" });
    const email = "beto@example.com";
    return Response.json(pathname === "/user" ? { id: 1, login: "Beto", name: "Beto", email } : [{ email, primary: true, verified: true }]);
  });
  const toGitHub = await request("/sign-in/github", { method: "POST", headers: { origin } });
  const state = new URL(toGitHub.headers.get("location")!).searchParams.get("state")!;
  const back = await request(`/api/auth/callback/github?${new URLSearchParams({ code: "test", state })}`, { headers: { cookie: cookies(toGitHub) } });
  await db.execute(sql`insert into space_members (space_id, user_id) select 1, id from users`);
  return cookies(back);
}

it("the Workers entry opens encrypted text with its master key", async () => {
  const cookie = await signIn();
  await reachOf(db, { login: "Beto", userId: null }, "web", { masterKey, sealing: true }).own((space) => space.createRule({ product: "SHOP", area: "Checkout", sentence: "Stored encrypted." }));

  const page = await request("/rules/SHOP-001", { headers: { cookie } });
  expect(await page.text()).toContain("Stored encrypted.");
});

describe("the text from before encryption", () => {
  beforeEach(async () => {
    // Another test may have used the entry's module state, which says when to look again.
    vi.resetModules();
    ({ default: worker } = await import("../src/entry/worker"));
    vi.useFakeTimers({ toFake: ["Date"] });
  });
  afterEach(() => void vi.useRealTimers());

  // As the previous server, which opens encrypted text and stores readable text.
  const write = (sentence: string) => reachOf(db, { login: "Beto", userId: null }, "web", { masterKey, sealing: false }).own((space) => space.createRule({ product: "SHOP", area: "Checkout", sentence }));
  const readable = async (schema = "space_1") => (await db.execute<{ n: number }>(sql`select count(*)::int as n from ${sql.identifier(schema)}.rule_versions where sentence not like ' enc:1:%'`)).rows[0]!.n;
  const aMinuteLater = () => vi.setSystemTime(Date.now() + 60_000);

  it("is encrypted after a response, also what the previous server writes once none was left (RULARK-073 v1)", async () => {
    await write("Readable.");
    await request("/sign-in");
    expect(await readable()).toBe(0);
    await request("/sign-in");
    await write("Written by the previous server.");
    await request("/sign-in");
    expect(await readable()).toBe(1);
    aMinuteLater();
    await request("/sign-in");
    expect(await readable()).toBe(0);
    expect(logged()).toEqual([1, 1].map((rules) => expect.objectContaining({ event: "texts.encrypted", rules })));
  });

  it("stays as it is after a request that the rate limit refuses, and is encrypted after the next one (RULARK-073 v1)", async () => {
    await write("Readable.");
    vi.spyOn(env.RATE_LIMIT_OPEN_ROUTES, "limit").mockResolvedValueOnce({ success: false });
    expect((await request("/api/auth/oauth2/register", { method: "POST" })).status).toBe(429);
    expect(await readable()).toBe(1);
    await request("/sign-in");
    expect(await readable()).toBe(0);
  });

  it("is encrypted a minute after the database could not be reached (RULARK-073 v1)", async () => {
    await write("Readable.");
    const connect = pg.Client.prototype.connect as () => Promise<pg.Client>;
    let calls = 0;
    // The first connection serves the request, and the second one encrypts.
    vi.spyOn(pg.Client.prototype, "connect").mockImplementation(function (this: pg.Client) {
      return ++calls === 2 ? Promise.reject(new Error("no connection")) : connect.call(this);
    });
    await request("/sign-in");
    expect(logged()).toEqual([expect.objectContaining({ event: "texts.encryption_failed" })]);
    aMinuteLater();
    await request("/sign-in");
    expect(await readable()).toBe(0);
  });

  it("is encrypted in every other space while one of them fails (RULARK-073 v1)", async () => {
    const { id } = await newSpace(db, "Globex", "ana");
    await inReadableSpace(db, id, async (tx) => {
      await registerProduct(tx, { name: "Mail", prefix: "MAIL" });
      for (let i = 0; i < 11; i++) await createRule(tx, { product: "MAIL", area: "Sending", sentence: `Mail ${i}.` });
    });
    // Both spaces have a key already, and the master key does not open the one of the first space any more.
    await reachOf(db, { login: "ana", userId: "ana" }, "web", { masterKey, sealing: false }).own((space) => space.listProducts());
    await db.execute(sql`update spaces set text_key = ' enc:1:broken' where id = 1`);
    for (let i = 0; i < 2; i++) await request("/sign-in");
    expect(await readable(`space_${id}`)).toBe(0);
    const failures = () => logged().filter((line) => "space" in line && line.space === 1).length;
    expect(failures()).toBe(2);
    // The next look finds nothing it can encrypt, so the one after it waits a minute.
    for (let i = 0; i < 2; i++) await request("/sign-in");
    expect(failures()).toBe(3);
    aMinuteLater();
    await request("/sign-in");
    expect(failures()).toBe(4);
  });
});
