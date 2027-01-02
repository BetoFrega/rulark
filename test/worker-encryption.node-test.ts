import { sql } from "drizzle-orm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { reachOf } from "../src/core/spaces";
import type { SpaceDb } from "../src/core/texts";
import worker, { encryptionConfig, type Env } from "../src/entry/worker";
import { databaseUrl } from "#test-env";
import { withTestDb } from "./db";

// Node only: Vitest does not give pg its Workers socket, and the entry opens its own connections.
const origin = "https://rulark.test";
const masterKey = "test-master-key-not-for-production";
const env: Env = {
  HYPERDRIVE: { connectionString: databaseUrl() },
  RATE_LIMIT_OPEN_ROUTES: { limit: async () => ({ success: true }) },
  PERSON_LIMIT: { idFromName: (name: string) => name, get: () => ({ fetch: async () => new Response("0") }) },
  BETTER_AUTH_URL: origin,
  BETTER_AUTH_SECRET: "test-secret-not-for-production-0123456789abcdef",
  GITHUB_CLIENT_ID: "id",
  GITHUB_CLIENT_SECRET: "secret",
  ALLOWED_GITHUB_IDS: "1",
  RULARK_MASTER_KEY: masterKey,
};

let db: SpaceDb;
let close: () => Promise<void>;
beforeEach(async () => {
  ({ db, close } = await withTestDb());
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

it("moves the keys to the new master key only once the current key is the next one and a former one is set, and logs how many are left", async () => {
  const cookie = await signIn();
  await reachOf(db, { login: "Beto", userId: null }, "web", { masterKey, sealing: true }).own((space) => space.createRule({ product: "SHOP", area: "Checkout", sentence: "Stored encrypted." }));
  const lines = vi.spyOn(console, "error").mockImplementation(() => {});
  const logged = () => lines.mock.calls.flat().filter((line) => String(line).includes("master_key."));
  const next = "next-master-key-not-for-production-0";
  const settings = { RULARK_MASTER_KEY: masterKey, RULARK_MASTER_KEY_NEXT: next, RULARK_MASTER_KEY_FORMER: masterKey };
  try {
    Object.assign(env, settings);
    await request("/rules/SHOP-001", { headers: { cookie } });
    expect(logged()).toEqual([]);

    env.RULARK_MASTER_KEY = next;
    await request("/rules/SHOP-001", { headers: { cookie } });
    expect(logged()).toEqual([expect.stringMatching(/master_key\.moved.*"moved":1.*"left":0/)]);

    delete env.RULARK_MASTER_KEY_NEXT;
    delete env.RULARK_MASTER_KEY_FORMER;
    expect(await (await request("/rules/SHOP-001", { headers: { cookie } })).text()).toContain("Stored encrypted.");
  } finally {
    env.RULARK_MASTER_KEY = masterKey;
    delete env.RULARK_MASTER_KEY_NEXT;
    delete env.RULARK_MASTER_KEY_FORMER;
  }
});

it("refuses a master key that is neither the next nor the former one while a former one is set", () => {
  const former = { RULARK_MASTER_KEY_FORMER: "former-master-key-not-for-production" };
  for (const other of [former, { ...former, RULARK_MASTER_KEY_NEXT: "next-master-key-not-for-production-0" }]) {
    expect(() => encryptionConfig({ ...env, ...other })).toThrow("must equal it or RULARK_MASTER_KEY_NEXT");
  }
});
