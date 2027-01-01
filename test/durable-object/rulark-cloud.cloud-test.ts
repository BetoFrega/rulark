import { env, exports } from "cloudflare:workers";
import { applyD1Migrations } from "cloudflare:test";
import { desc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import worker from "../../src/cloud/d1-worker";
import { emails, waitlist } from "../../src/cloud/sqlite-schema";
import * as shared from "../../src/db/shared-sqlite-schema";
import type { D1Env, Operator } from "../../src/entry/d1-worker";
import { Browser, origin, stubGitHub } from "../sign-in-client";

const bindings = env as unknown as D1Env & { MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
const db = drizzle(bindings.DB);
const DAY = 86_400_000;

let account: { id: number; login: string };
let sent: { to: string; text: string }[];
let logged: string[];
// The calls to D1 and to the objects.
let trips: string[];

const counted = <T extends object>(target: T, name: string): T =>
  new Proxy(target, {
    get: (_, key) => (...args: unknown[]) => {
      trips.push(`${name}: ${String(key)}`);
      return (target as unknown as Record<string | symbol, (...args: unknown[]) => unknown>)[key]!(...args);
    },
  });
const traced: D1Env = { ...bindings, DB: counted(bindings.DB, "D1"), SPACE: { getByName: (space, options) => counted(bindings.SPACE.getByName(space, options), "space") } };

beforeEach(async () => {
  await applyD1Migrations(bindings.DB, bindings.MIGRATIONS);
  for (const table of [waitlist, emails, shared.users]) await db.delete(table);
  [sent, logged, trips] = [[], [], []];
  vi.spyOn(console, "error").mockImplementation((line: string) => void logged.push((JSON.parse(line) as { event: string }).event));
  // GitHub's account, as the waitlist reads it too.
  const github = stubGitHub(() => account, globalThis.fetch);
  vi.stubGlobal("fetch", async (input: RequestInfo, init?: RequestInit) => {
    const response = await github(input, init);
    return new Request(input, init).url === "https://api.github.com/user" ? Response.json({ ...((await response.json()) as object), created_at: "2020-01-01T00:00:00Z", public_repos: 3 }) : response;
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function answer(request: Request): Promise<Response> {
  const after: Promise<unknown>[] = [];
  const response = await worker.fetch(request, { ...traced, EMAIL: { send: async (email) => void sent.push(email) }, EMAIL_FROM: "rulark@example.com", RATE_LIMIT_OPEN_ROUTES: { limit: async () => ({ success: true }) } }, { waitUntil: (work) => void after.push(work) });
  await Promise.all(after);
  return response;
}

const form = (fields: Record<string, string>) => ({ method: "POST", headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });

// GitHub sends a person who joins the waitlist back to another address than a person who signs in.
async function joined(login: string, id: number, ref?: string): Promise<Browser> {
  account = { id, login };
  const browser = new Browser(answer);
  if (ref) await browser.open(`/waitlist?ref=${ref}`);
  const away = await answer(new Request(`${origin}/waitlist/join`, { ...form({}), redirect: "manual" }));
  browser.cookies.set("rulark_waitlist_state", /rulark_waitlist_state=([^;]+)/.exec(away.headers.get("set-cookie")!)![1]!);
  const back = new URL(new URL(away.headers.get("location")!).searchParams.get("redirect_uri")!);
  await browser.open(`${back.pathname}?${new URLSearchParams({ code: "test-code", state: new URL(away.headers.get("location")!).searchParams.get("state")! })}`);
  return browser;
}

async function signedIn(login: string, id: number): Promise<Browser> {
  account = { id, login };
  const browser = new Browser(answer);
  await browser.submit(await browser.open("/sign-in"));
  await browser.open("/email/accept", form({ next: "/" }));
  return browser;
}

const logins = async () => (await db.select().from(waitlist)).map((w) => [w.githubLogin, w.broughtBy]);

test("a person waits, brings another, is let in by the operator and signs in", async () => {
  const carla = await joined("carla", 5);
  expect(await (await carla.open("/email/accept", form({ next: "/waitlist" }))).text()).toContain("carla");
  const [{ linkCode } = { linkCode: "" }] = await db.select().from(waitlist);
  const dora = await joined("dora", 6, linkCode);
  await dora.open("/email/accept", form({ next: "/waitlist" }));

  const operator = await signedIn("ana", 1);
  const page = await (await operator.open("/operator")).text();
  expect(page.indexOf("carla")).toBeLessThan(page.indexOf("dora"));
  await operator.open("/operator/let-in", form({ id: "5" }));
  expect(sent.map(({ to }) => to)).toEqual(["carla@example.com"]);

  await signedIn("carla", 5);
  expect(await db.select({ login: shared.users.githubLogin }).from(shared.users).where(eq(shared.users.githubId, "5"))).toEqual([{ login: "carla" }]);

  // Carla is in, so only Dora can leave.
  await carla.open("/waitlist/leave", form({}));
  await dora.open("/waitlist/leave", form({}));
  expect(await logins()).toEqual([["carla", null]]);
  expect((await db.select().from(emails)).map((e) => e.githubId).sort()).toEqual(["1", "5"]);
  expect(logged).toEqual([]);
});

test("a person gets one link a minute and five a day, also for requests made at the same moment (CLOUD-034 v2)", async () => {
  const bruno = await signedIn("bruno", 2);
  const ask = () => bruno.open("/email", form({ next: "/", address: "bruno@work.example" }));
  expect((await Promise.all([ask(), ask(), ask()])).filter((response) => response.status === 429)).toHaveLength(2);
  for (let link = 2; link <= 5; link++) {
    await db.update(emails).set({ sentAt: new Date(Date.now() - 61_000) });
    expect((await ask()).status).toBe(200);
  }
  await db.update(emails).set({ sentAt: new Date(Date.now() - 61_000) });
  expect(await (await ask()).text()).toContain("five links in the last day");
  await db.update(emails).set({ sentSince: new Date(Date.now() - DAY - 1000) });
  expect((await ask()).status).toBe(200);

  const link = new URL(/https:\S+/.exec(sent.at(-1)!.text)![0]);
  await bruno.submit(await bruno.open(link.pathname + link.search));
  expect(await db.select({ confirmed: emails.confirmed, sentCount: emails.sentCount }).from(emails)).toEqual([{ confirmed: "bruno@work.example", sentCount: 1 }]);
});

test("a page of Rules takes one trip, also for who came from the waitlist, and asks for an address first (CLOUD-028 v2)", async () => {
  await db.insert(waitlist).values({ githubId: "9", githubLogin: "gil", linkCode: "g", letInAt: new Date() });
  const gil = await signedIn("gil", 9);
  await gil.open("/spaces", form({ name: "Acme" }));
  await gil.open("/products", form({ name: "Shop", prefix: "ACM" }));
  trips = [];
  expect(await (await gil.open("/")).text()).toContain("Acme");
  expect(trips).toEqual(["space: openPage"]);
  expect(await (await gil.open("/settings/members")).text()).toContain("3 people");

  await db.delete(emails);
  await gil.open("/");
  expect(new URL(gil.url).pathname).toBe("/email");
  await db.delete(waitlist);
  // Nobody lets them in anymore.
  expect((await gil.open("/settings/members")).status).toBe(403);
});

test("a person takes what Rulark Cloud keeps about them, and it goes with their account (RULARK-218 v2, RULARK-219)", async () => {
  const dora = await signedIn("dora", 4);
  await db.insert(waitlist).values([{ githubId: "4", githubLogin: "dora", linkCode: "d", letInAt: new Date() }, { githubId: "7", githubLogin: "eva", linkCode: "e", broughtBy: "4", counted: true }]);
  await db.update(emails).set({ confirmed: "dora@work.example" });
  // An invite sent to the address that only Rulark Cloud knows.
  const ana = await signedIn("ana", 1);
  await ana.open("/spaces", form({ name: "Acme" }));
  const [space] = await db.select({ id: shared.spaces.id }).from(shared.spaces).orderBy(desc(shared.spaces.id)).limit(1);
  await ana.open("/invites", form({ space: String(space!.id), email: "dora@work.example", access: "whole" }));
  expect(await (await ana.open("/settings/members")).text()).toContain("dora@work.example");
  expect(await (await dora.open("/account/data.json")).json()).toMatchObject({ email: { confirmed: "dora@work.example" }, waitlist: { linkCode: "d" } });

  await dora.submit(await dora.open("/account/delete"));
  expect(sent.at(-1)!.to).toBe("dora@work.example");
  const link = new URL(/https:\S+/.exec(sent.at(-1)!.text)![0]);
  expect(await (await dora.submit(await dora.open(link.pathname + link.search))).text()).toContain("Your account was deleted.");

  expect(await logins()).toEqual([["eva", null]]);
  expect((await db.select().from(emails)).map((e) => e.githubId)).toEqual(["1"]);
  expect(await (await ana.open("/settings/members")).text()).not.toContain("dora@work.example");
});

test("the daily run erases who never confirmed an address (CLOUD-042 v1)", async () => {
  await joined("eva", 5);
  await joined("fabio", 6);
  await db.update(waitlist).set({ joinedAt: new Date(Date.now() - 31 * DAY) }).where(eq(waitlist.githubId, "5"));
  await worker.scheduled({}, bindings);
  expect(await logins()).toEqual([["fabio", null]]);
  expect(logged).toEqual(["waitlist.erased"]);
});

test("the operator's command finds its way into Rulark Cloud's Worker too", async () => {
  expect(await (exports as unknown as { Operator: Pick<Operator, "deleteSpace"> }).Operator.deleteSpace(0, "Nobody's")).toBe(false);
});
