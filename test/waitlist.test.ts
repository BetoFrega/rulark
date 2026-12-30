import { eq } from "drizzle-orm";
import { createLocalJWKSet } from "jose";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clientConfig } from "#test-env";
import { createApp } from "../src/app";
import type { SignInConfig } from "../src/auth";
import { sendTermsNotices } from "../src/cloud/agreements";
import { account as cloudData } from "../src/cloud/account";
import { LINKS_A_DAY } from "../src/cloud/email";
import { cloudExtension } from "../src/cloud/extension";
import { agreements, emails, waitlist } from "../src/cloud/schema";
import { checkNotice, TERMS, type TermsVersion } from "../src/cloud/terms";
import { eraseStale, isLetIn, join, queue } from "../src/cloud/waitlist";
import type { SpaceDb } from "../src/core/texts";
import { personalData } from "../src/core/account";
import { askAccountDeletion, deleteAccount } from "../src/core/account-deletion";
import { createDb } from "../src/db/client";
import { users } from "../src/db/schema";
import type { Email } from "../src/web/invite-email";
import { withTestDb } from "./db";

// Rulark Cloud as a browser sees it, with GitHub and the email service replaced at the network boundary.
const origin = "https://rulark.test";
const config: SignInConfig = {
  baseUrl: origin,
  secret: "test-secret-not-for-production-0123456789abcdef",
  github: { clientId: "test-github-client-id", clientSecret: "test-github-client-secret" },
  allowedGithubIds: new Set(["1"]),
};
const OPERATOR = "1";

let db: SpaceDb;
let close: () => Promise<void>;
let sent: Email[];
let versions: TermsVersion[];
let emailFails: boolean;
let account: { id: number; login: string; created_at: string; public_repos: number; verified: boolean };

function github(login: string, id: number, known: Partial<typeof account> = {}) {
  account = { id, login, created_at: "2020-01-01T00:00:00Z", public_repos: 3, verified: true, ...known };
}

async function app(request: Request): Promise<Response> {
  const own = new pg.Client(clientConfig());
  await own.connect();
  const response = await createApp({
    db: createDb(own),
    log: () => {},
    signIn: config,
    githubActionsKeys: createLocalJWKSet({ keys: [] }),
    encryption: { masterKey: "test-master-key-not-for-production", sealing: false },
    sendEmail: async (email) => {
      if (emailFails) throw new Error("no service");
      sent.push(email);
    },
    extension: cloudExtension(OPERATOR, undefined, versions),
  }).fetch(request);
  void own.end();
  return response;
}

// Keeps cookies and follows redirects; leaving for GitHub, it comes back to the callback it asked for.
class Browser {
  private cookies = new Map<string, string>();
  url = "";

  async open(path: string, init: RequestInit = {}): Promise<{ status: number; html: string }> {
    let url = new URL(path, origin);
    let response = await this.send(url, init);
    for (let hops = 0; hops < 10 && response.status >= 300 && response.status < 400; hops++) {
      let next = new URL(response.headers.get("location")!, origin);
      if (next.hostname === "github.com") {
        const callback = next.searchParams.get("redirect_uri")!;
        next = new URL(`${callback}?${new URLSearchParams({ code: "test-code", state: next.searchParams.get("state")! })}`);
      }
      url = next;
      response = await this.send(url, {});
    }
    this.url = url.pathname + url.search;
    return { status: response.status, html: (await response.text()).replaceAll("<!-- -->", "") };
  }

  post(path: string, fields: Record<string, string | string[]> = {}) {
    const body = new URLSearchParams(Object.entries(fields).flatMap(([name, value]) => [value].flat().map((v) => [name, v])));
    return this.open(path, { method: "POST", headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: body.toString() });
  }

  private async send(url: URL, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("accept", "text/html");
    headers.set("sec-fetch-mode", "navigate");
    if (this.cookies.size) headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    const response = await app(new Request(url, { ...init, headers, redirect: "manual" }));
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const at = pair!.indexOf("=");
      const value = pair!.slice(at + 1);
      if (value) this.cookies.set(pair!.slice(0, at), value);
      else this.cookies.delete(pair!.slice(0, at));
    }
    return response;
  }
}

// Joins the waitlist and accepts the address GitHub verified.
async function joined(login: string, id: number, through?: string, known: Partial<typeof account> = {}) {
  github(login, id, known);
  const browser = new Browser();
  if (through) await browser.open(`/waitlist?ref=${through}`);
  await browser.post("/waitlist/join");
  await browser.post("/email/accept", { next: "/waitlist" });
  return browser;
}

const codeOf = async (id: string) => (await db.select().from(waitlist).where(eq(waitlist.githubId, id)))[0]!.linkCode;

async function operator() {
  github("Beto", 1);
  const browser = new Browser();
  await browser.open("/sign-in");
  await browser.post("/sign-in/github", { next: "/operator" });
  await browser.post("/email/accept", { next: "/operator" });
  return browser;
}

describe("Rulark Cloud", () => {
  beforeEach(async () => {
    ({ db, close } = await withTestDb());
    sent = [];
    emailFails = false;
    versions = [];
    github("bruno", 2);
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new Request(input, init).url;
      const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
      const address = { email: `${account.login}@example.com`, primary: true, verified: account.verified };
      if (url === "https://github.com/login/oauth/access_token") return json({ access_token: "gho_test", token_type: "bearer", scope: "read:user,user:email" });
      if (url === "https://api.github.com/user") return json({ ...account, name: account.login, email: address.email, avatar_url: "" });
      if (url === "https://api.github.com/user/emails") return json([address]);
      return realFetch(input, init);
    });
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    await close();
  });

  it("gives a person what the Cloud keeps about them and erases it with their account (RULARK-218 v1, RULARK-219 v1)", async () => {
    await joined("ana", 2);
    await joined("bruno", 3, await codeOf("2"));
    await db.insert(users).values({ id: "ana", name: "ana", email: "ana@github.test", githubId: "2", githubLogin: "ana" });

    const data = await personalData(db, { login: "ana", userId: "ana" }, undefined, cloudData);
    expect(data).toMatchObject({ email: { confirmed: "ana@example.com" }, waitlist: { githubLogin: "ana" } });
    expect(JSON.stringify(data)).not.toContain("bruno");

    const { token, email } = await askAccountDeletion(db, "ana", cloudData);
    expect(email).toBe("ana@example.com");
    await deleteAccount(db, token, "ana", cloudData);

    expect((await db.select().from(waitlist)).map((w) => [w.githubLogin, w.broughtBy])).toEqual([["bruno", null]]);
    expect((await db.select().from(emails)).map((e) => e.githubId)).toEqual(["3"]);
  });

  describe("joining the waitlist (CLOUD-019 v1)", () => {
    it("stores nothing until the person asks to join, and then signs them in to nothing", async () => {
      const browser = new Browser();
      expect((await browser.open("/waitlist")).html).toContain("Join with GitHub");
      expect(await queue(db)).toEqual([]);

      await browser.post("/waitlist/join");
      expect((await db.select().from(waitlist)).map((w) => w.githubLogin)).toEqual(["bruno"]);
      await browser.open("/rules/SHOP-001");
      expect(browser.url).toContain("/sign-in");
    });

    it("keeps the first date when the person joins again", async () => {
      await joined("bruno", 2);
      const [first] = await queue(db);
      await joined("bruno", 2);
      expect(await queue(db)).toEqual([first]);
    });

    it("sends an account that can already sign in to sign in", async () => {
      github("Beto", 1);
      const browser = new Browser();
      await browser.post("/waitlist/join");
      expect(browser.url).toBe("/sign-in");
      expect(await queue(db)).toEqual([]);
    });

    it("is offered to an account that sign-in refuses", async () => {
      const browser = new Browser();
      await browser.open("/sign-in");
      const refused = await browser.post("/sign-in/github");
      expect(refused.html).toContain('href="/waitlist"');
    });
  });

  describe("the queue", () => {
    it("shows a person who counted for them and no place, the link to invite and the address (CLOUD-020 v2, CLOUD-021 v1)", async () => {
      await joined("ana", 2);
      const bruno = await joined("bruno", 3);
      const { html } = await bruno.open("/waitlist");
      expect(html).toContain("You are on the waitlist");
      expect(html).toContain("Nobody has counted yet.");
      expect(html).not.toMatch(/number \d|in the queue,/);
      await joined("carla", 4, await codeOf("3"));
      expect((await bruno.open("/waitlist")).html).toContain("1 person has counted so far.");
      expect(html).toContain(`${origin}/waitlist?ref=${await codeOf("3")}`);
      expect(html).toContain("bruno@example.com");
    });

    it("gives a point for an account old enough with a public repository, and puts it ahead (CLOUD-022 v1, CLOUD-023 v1)", async () => {
      await joined("first", 2);
      await joined("ana", 3);
      const ana = await codeOf("3");
      await joined("real", 4, ana);
      await joined("new", 5, ana, { created_at: new Date().toISOString() });
      await joined("empty", 6, ana, { public_repos: 0 });
      // Already on the list, so opening the link gives nothing.
      await joined("first", 2, ana);
      expect((await queue(db)).map((w) => [w.githubLogin, w.points])).toEqual([["ana", 1], ["first", 0], ["real", 0], ["new", 0], ["empty", 0]]);
    });

    it("gives a place, and the point of who brought them, only once an address is confirmed (CLOUD-032 v1)", async () => {
      await joined("ana", 2);
      github("bruno", 3);
      const bruno = new Browser();
      await bruno.open(`/waitlist?ref=${await codeOf("2")}`);
      expect((await bruno.post("/waitlist/join")).html).toContain("once you confirm an address");
      expect((await queue(db)).map((w) => [w.githubLogin, w.points])).toEqual([["ana", 0]]);
      const beto = await operator();
      await beto.post("/operator/let-in", { id: "3" });
      expect(await isLetIn(db, "3")).toBe(false);
      await bruno.post("/email/accept", { next: "/waitlist" });
      expect((await queue(db)).map((w) => [w.githubLogin, w.points])).toEqual([["ana", 1], ["bruno", 0]]);
    });

    it("counts for the last link opened, and keeps it for 30 days (CLOUD-033 v1)", async () => {
      await joined("ana", 2);
      await joined("carla", 4);
      github("bruno", 3);
      const bruno = new Browser();
      await bruno.open(`/waitlist?ref=${await codeOf("2")}`);
      await bruno.open(`/waitlist?ref=${await codeOf("4")}`);
      await bruno.post("/waitlist/join");
      expect((await db.select().from(waitlist).where(eq(waitlist.githubId, "3")))[0]!.broughtBy).toBe("4");

      const opened = await app(new Request(`${origin}/waitlist?ref=${await codeOf("2")}`));
      expect(opened.headers.get("set-cookie")).toContain("Max-Age=2592000");
    });

    it("gives no point for a person's own link (CLOUD-022 v1)", async () => {
      await joined("ana", 2);
      await join(db, { githubId: "2", githubLogin: "ana", githubEmail: null, createdAt: new Date(0), publicRepositories: 1 }, await codeOf("2"));
      expect((await queue(db))[0]!.points).toBe(0);
    });
  });

  describe("leaving the waitlist", () => {
    it("erases the person once they confirm, with the point they gave and the points they had (CLOUD-039 v2)", async () => {
      await joined("ana", 2);
      const bruno = await joined("bruno", 3, await codeOf("2"));
      await joined("carla", 4, await codeOf("3"));
      expect((await bruno.open("/waitlist/leave")).html).toContain("Leave and erase");
      expect(await queue(db)).toHaveLength(3);

      expect((await bruno.post("/waitlist/leave")).html).toContain("You left the waitlist");
      expect((await bruno.open("/waitlist")).html).toContain("Join with GitHub");
      expect((await queue(db)).map((w) => [w.githubLogin, w.points, w.broughtBy])).toEqual([["ana", 0, null], ["carla", 0, null]]);
      // Bruno accepted the address GitHub verified, so no link was sent and nothing of him stays.
      expect((await db.select().from(emails)).map((e) => e.githubId).sort()).toEqual(["2", "4"]);
    });

    it("keeps only the count of links, for a day, so that leaving does not lift the limit (CLOUD-039 v2, CLOUD-034 v2)", async () => {
      const bruno = await joined("bruno", 3);
      await bruno.post("/email", { next: "/waitlist", address: "someone@work.example" });
      await bruno.post("/waitlist/leave");
      const [kept] = await db.select().from(emails);
      expect(kept).toMatchObject({ githubId: "3", confirmed: null, pending: null, tokenHash: null, sentCount: 1 });

      await bruno.post("/waitlist/join");
      expect((await bruno.post("/email", { next: "/waitlist", address: "someone@work.example" })).html).toContain("wait a minute");
      await bruno.post("/email/accept", { next: "/waitlist" });
      await bruno.post("/waitlist/leave");
      await eraseStale(db, new Date(Date.now() + 25 * 60 * 60 * 1000));
      expect(await db.select().from(emails)).toEqual([]);
    });

    it("offers leaving before any address is confirmed (CLOUD-039 v2, CLOUD-028 v2)", async () => {
      const bruno = new Browser();
      expect((await bruno.post("/waitlist/join")).html).toContain('href="/waitlist/leave"');
      await bruno.post("/waitlist/leave");
      expect(await db.select().from(waitlist)).toEqual([]);
    });

    it("erases by itself who did not confirm an address within 30 days (CLOUD-042 v1)", async () => {
      await joined("ana", 2);
      github("bruno", 3);
      await new Browser().post("/waitlist/join");
      expect(await eraseStale(db, new Date(Date.now() + 29 * 24 * 60 * 60 * 1000))).toBe(0);
      expect(await eraseStale(db, new Date(Date.now() + 31 * 24 * 60 * 60 * 1000))).toBe(1);
      expect((await db.select().from(waitlist)).map((w) => w.githubLogin)).toEqual(["ana"]);
    });
  });

  describe("the page of who runs Rulark Cloud", () => {
    it("lists the queue with who brought whom, and is no page for anyone else (CLOUD-024 v1)", async () => {
      await joined("ana", 2);
      const bruno = await joined("bruno", 3, await codeOf("2"));
      expect((await bruno.open("/operator")).html).not.toContain("Waitlist:");
      const { html } = await (await operator()).open("/operator");
      expect(html).toContain("Waitlist: 2 waiting");
      expect(html).toContain("brought by ana");
    });

    it("names the first of the queue before letting them in (CLOUD-025 v1, CLOUD-027 v1)", async () => {
      await joined("ana", 2);
      const bruno = await joined("bruno", 3);
      await joined("carla", 4);
      const beto = await operator();
      const review = await beto.post("/operator/next", { count: "2" });
      expect(review.html).toContain("Let in 2 people?");
      expect(review.html).not.toContain("carla");
      expect(await isLetIn(db, "2")).toBe(false);
      sent = [];

      await beto.post("/operator/let-in", { id: ["2", "3"] });
      expect(sent.map((e) => e.to)).toEqual(["ana@example.com", "bruno@example.com"]);
      expect(sent[0]!.text).toContain(`${origin}/sign-in`);
      expect((await queue(db)).map((w) => w.githubLogin)).toEqual(["carla"]);
      expect((await bruno.open("/waitlist")).html).toContain("You are in");
    });

    it("lets in any one person, who can then sign in (CLOUD-026 v1, CLOUD-027 v1, RULARK-003 v4)", async () => {
      await joined("ana", 2);
      await joined("bruno", 3);
      const beto = await operator();
      emailFails = true;
      const result = await beto.post("/operator/let-in", { id: "3" });
      expect(result.html).toContain("No email reached bruno");

      github("bruno", 3);
      const browser = new Browser();
      await browser.open("/sign-in");
      await browser.post("/sign-in/github", { next: "/" });
      expect(browser.url).not.toContain("error");
      expect((await queue(db)).map((w) => w.githubLogin)).toEqual(["ana"]);
    });
  });

  describe("the email address of a person of Rulark Cloud", () => {
    it("is asked before any page of a signed-in person, with what it is used for (CLOUD-028 v2, CLOUD-031 v1)", async () => {
      github("Beto", 1);
      const browser = new Browser();
      await browser.open("/sign-in");
      const asked = await browser.post("/sign-in/github", { next: "/products" });
      expect(browser.url).toBe("/email?next=%2Fproducts");
      expect(asked.html).toContain("uses it to write to you about your access and about Rulark");
      await browser.post("/email/accept", { next: "/products" });
      expect(browser.url).toBe("/products");
    });

    it("takes the address GitHub verified with no link, and no other one so (CLOUD-029 v1)", async () => {
      github("bruno", 2, { verified: false });
      const browser = new Browser();
      const page = await browser.post("/waitlist/join");
      expect(page.html).not.toContain("Use bruno@example.com");
      expect((await browser.post("/email/accept", { next: "/waitlist" })).status).toBe(400);
    });

    it("takes a typed address only once its link is confirmed (CLOUD-030 v2)", async () => {
      const browser = new Browser();
      await browser.post("/waitlist/join");
      await browser.post("/email", { next: "/waitlist", address: "bruno@work.example" });
      expect(sent[0]!.to).toBe("bruno@work.example");
      expect((await browser.open("/waitlist")).html).toContain("We sent a link to");

      const link = new URL(/https:\S+/.exec(sent[0]!.text)![0]);
      // Opening it, as a mail server does, confirms nothing.
      await new Browser().open(link.pathname + link.search);
      expect((await db.select().from(emails))[0]!.confirmed).toBeNull();
      const page = await new Browser().post("/email/confirm", { token: link.searchParams.get("token")!, next: link.searchParams.get("next")! });
      expect(page.html).toContain('href="/waitlist"');
      expect((await browser.open("/waitlist")).html).toContain("bruno@work.example");
    });

    it("refuses a link after a day (CLOUD-030 v2)", async () => {
      const browser = new Browser();
      await browser.post("/waitlist/join");
      await browser.post("/email", { next: "/waitlist", address: "bruno@work.example" });
      await db.update(emails).set({ sentAt: new Date(Date.now() - 25 * 60 * 60 * 1000) });
      const link = new URL(/https:\S+/.exec(sent[0]!.text)![0]);
      expect((await new Browser().open(link.pathname + link.search)).status).toBe(410);
    });

    it("sends a person only five links a day (CLOUD-034 v2)", async () => {
      const browser = new Browser();
      await browser.post("/waitlist/join");
      for (let i = 0; i <= LINKS_A_DAY; i++) {
        await browser.post("/email", { next: "/waitlist", address: "someone@work.example" });
        await db.update(emails).set({ sentAt: new Date(Date.now() - 61_000) });
      }
      expect(sent).toHaveLength(LINKS_A_DAY);
      expect((await browser.post("/email", { next: "/waitlist", address: "someone@work.example" })).html).toContain("Try again tomorrow.");
    });

    it("sends at most one link a minute, also for requests made at the same moment (CLOUD-034 v2)", async () => {
      const browser = new Browser();
      await browser.post("/waitlist/join");
      const send = () => browser.post("/email", { next: "/waitlist", address: "someone@work.example" });
      await Promise.all(Array.from({ length: 3 }, send));
      expect(sent).toHaveLength(1);
      expect((await send()).html).toContain("wait a minute");
    });
  });

  describe("the Terms of Service", () => {
    const first: TermsVersion = { version: 1, publishedOn: "2026-01-01", effectiveOn: "2026-01-01", needsAgreement: true, changes: "", terms: "The first terms.", privacy: "What we keep." };
    const second = (effectiveOn: string): TermsVersion => ({ ...first, version: 2, publishedOn: "2026-02-01", effectiveOn, changes: "Teams get a new limit.", terms: "The second terms." });
    const agreed = async () => (await db.select().from(agreements)).map((a) => [a.githubId, a.version]);

    it("is agreed to with the button that confirms the address, after it can be read (CLOUD-002 v3)", async () => {
      versions = [first];
      github("bruno", 2);
      const browser = new Browser();
      const asked = await browser.post("/waitlist/join");
      expect(asked.html).toContain("Agree and use bruno@example.com");
      expect(asked.html).toContain('href="/terms"');
      expect(asked.html).toContain('action="/waitlist/sign-out"');
      expect((await browser.open("/terms")).html).toContain("The first terms.");
      expect((await browser.open("/privacy")).html).toContain("What we keep.");
      expect(await agreed()).toEqual([]);
      await browser.post("/email/accept", { next: "/waitlist", version: "1" });
      expect(browser.url).toBe("/waitlist");
      expect(await agreed()).toEqual([["2", 1]]);
      // It goes in their download, and leaving erases it (RULARK-219, CLOUD-039).
      expect(await cloudData.data(db, "2")).toMatchObject({ termsAgreed: [{ version: 1 }] });
      await browser.post("/waitlist/leave");
      expect(await agreed()).toEqual([]);
    });

    it("is agreed to on the page of the link of a typed address (CLOUD-002 v3)", async () => {
      versions = [first];
      const browser = new Browser();
      await browser.post("/waitlist/join");
      await browser.post("/email", { next: "/waitlist", address: "bruno@work.example" });
      const link = new URL(/https:\S+/.exec(sent[0]!.text)![0]);
      expect((await browser.open(link.pathname + link.search)).html).toContain("Agree and confirm bruno@work.example");
      await browser.post("/email/confirm", { token: link.searchParams.get("token")!, next: "/waitlist", version: "1" });
      expect(await agreed()).toEqual([["2", 1]]);
    });

    it("is asked of a person who confirmed before there were terms, before any page (CLOUD-002 v3)", async () => {
      const beto = await operator();
      versions = [first];
      const asked = await beto.open("/operator");
      expect(beto.url).toBe("/terms/agree?next=%2Foperator");
      expect(asked.html).toContain("Agree and continue");
      expect(asked.html).toContain('action="/sign-out"');
      expect(asked.html).toContain('href="/account"');
      await beto.open("/account");
      expect(beto.url).toBe("/account");
      await beto.post("/terms/agree", { next: "/operator", version: "1" });
      expect(beto.url).toBe("/operator");
    });

    it("is asked again once a new version takes effect, showing what changed (CLOUD-041 v2)", async () => {
      versions = [first];
      const beto = await operator();
      await beto.post("/terms/agree", { next: "/operator", version: "1" });
      versions = [first, second("2999-01-01")];
      await beto.open("/operator");
      expect(beto.url).toBe("/operator");
      versions = [first, second("2026-03-01")];
      const asked = await beto.open("/operator");
      expect(beto.url).toBe("/terms/agree?next=%2Foperator");
      expect(asked.html).toContain("What changed: Teams get a new limit.");
      expect(asked.html).toContain('href="/account"');
      await beto.open("/account");
      expect(beto.url).toBe("/account");
    });

    it("emails who agreed to the previous version once, before the new one takes effect (CLOUD-040 v2)", async () => {
      versions = [first];
      await joined("bruno", 2);
      await db.insert(agreements).values({ githubId: "2", version: 1 });
      await joined("carla", 4);
      const send = (day: string, all = [first, second("2026-03-01")]) =>
        sendTermsNotices({ db, versions: all, sendEmail: async (email) => void sent.push(email), log: () => {}, baseUrl: origin, day });
      await send("2026-01-31");
      await send("2026-02-01", [first, { ...second("2026-03-01"), needsAgreement: false }]);
      expect(sent).toEqual([]);
      await send("2026-02-01");
      await send("2026-02-02");
      expect(sent.map((e) => e.to)).toEqual(["bruno@example.com"]);
      expect(sent[0]!.text).toContain("2026-03-01");
      expect(sent[0]!.text).toContain("Teams get a new limit.");
      expect(sent[0]!.text).toContain(`${origin}/terms?version=2`);
    });

    it("cannot be published with less than 15 days of notice, or 30 when closing (CLOUD-040 v2)", () => {
      expect(() => checkNotice(TERMS)).not.toThrow();
      expect(() => checkNotice([first, second("2026-02-16")])).toThrow();
      expect(() => checkNotice([first, second("2026-02-17")])).not.toThrow();
      expect(() => checkNotice([first, second("2026-03-01"), { ...first, version: 3, publishedOn: "2026-02-02", effectiveOn: "2026-02-02", needsAgreement: false }])).toThrow();
      expect(() => checkNotice([first, { ...second("2026-02-17"), closing: true }])).toThrow();
    });
  });
});
