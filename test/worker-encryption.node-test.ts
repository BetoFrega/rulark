import { sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createRule } from "../src/core/rules";
import { reachOf } from "../src/core/spaces";
import type { SpaceDb } from "../src/core/texts";
import entry, { type Env } from "../src/entry/worker";
import { databaseUrl } from "#test-env";
import { withTestDb } from "./db";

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
  await reachOf(db, { login: "Beto", userId: null }, { masterKey, sealing: true }).own((space) => space.createRule({ product: "SHOP", area: "Checkout", sentence: "Stored encrypted." }));

  const page = await request("/rules/SHOP-001", { headers: { cookie } });
  expect(await page.text()).toContain("Stored encrypted.");
});

it("the Workers entry encrypts the text from before encryption after a response, and stops when none is left (RULARK-073 v1)", async () => {
  // Another test may have used up the entry's module state, which says whether readable text can be left.
  vi.resetModules();
  ({ default: worker } = await import("../src/entry/worker"));
  await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Readable." });
  await request("/sign-in");
  const { rows } = await db.execute<{ sentence: string }>(sql`select sentence from rule_versions`);
  expect(rows).toEqual([{ sentence: expect.stringMatching(/^ enc:1:/) }]);
  for (let i = 0; i < 2; i++) await request("/sign-in");
  expect(logged()).toEqual([expect.objectContaining({ event: "texts.encrypted", rules: 1 }), expect.objectContaining({ event: "texts.encrypted", rules: 0 })]);
});
