import { AxeBuilder } from "@axe-core/playwright";
import { preferenceStore } from "../src/core/preferences";
import { serve } from "@hono/node-server";
import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type Locator, type Page } from "playwright";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpaceDb } from "../src/core/texts";
import type { Log } from "../src/log";
import * as rules from "../src/core/rules";
import { createApp } from "../src/app";
import { makeInvite } from "../src/core/invites";
import { registerProduct } from "../src/core/products";
import { getRule, listRules } from "../src/core/rules";
import { spaceMembers, spaceRoles, spaces, users } from "../src/db/schema";
import { start } from "../src/entry/node";
import cloud from "../src/cloud/worker";
import { emails, waitlist } from "../src/cloud/schema";
import { confirm } from "../src/cloud/email";
import type { MemberLimit } from "../src/core/limits";
import type { Role } from "../src/core/roles";
import { reachOf } from "../src/core/spaces";
import type { SendEmail } from "../src/web/invite-email";
import { createWebApp, INVITE_COOKIE, type WebEnv } from "../src/web/routes";
import { RefusalPage } from "../src/web/layout";
import { setPersonBlocked, setSpaceBlocked } from "../src/core/blocks";
import { AgentsPage, ConsentPage, NotAllowedPage, SignInPage } from "../src/web/sign-in-pages";
import { databaseUrl } from "#test-env";
import { connect, send } from "./ci";
import { approvePending, newSpace, withTestDb } from "./db";
import { failOnLog } from "./mcp-client";
import { releaseDelta, takeDelta, answerQuestion, askQuestion, changeRule, createRule, moveRule, withdrawApproval, withdrawPending } from "./core";

// ACCESSIBILITY.md §5: an axe check for each web page in each state, in a real browser so that
// contrast and focus are checked too. Node only: the browser cannot run inside the Workers runtime.
let browser: Browser;
let page: Page;
let base: string;
let stop: () => Promise<void>;
let db: SpaceDb;
let close: () => Promise<void>;

beforeAll(async () => {
  const server = start({ databaseUrl: databaseUrl(), port: 0 });
  await new Promise((resolve) => server.server.once("listening", resolve));
  base = `http://127.0.0.1:${(server.server.address() as AddressInfo).port}`;
  stop = server.stop;
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser.close();
  await stop();
});
beforeEach(async () => {
  ({ db, close } = await withTestDb());
  page = await (await browser.newContext()).newPage();
});
afterEach(async () => {
  await page.context().close();
  await close();
});

// Opens one of the menus of the filters with the keyboard.
async function openMenu(name: string) {
  await tabTo(page.locator(".picker summary", { hasText: name }));
  await page.keyboard.press("Enter");
}

async function expectAccessible(path: string, origin = base) {
  await page.goto(origin + path);
  await expectNoViolations();
}

async function expectNoViolations() {
  // A Rule still fading in would be measured at a contrast it only passes through.
  await page.evaluate(() => document.getAnimations().forEach((a) => a.finish()));
  const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

// The dark theme changes only colors.
async function expectContrastInDark() {
  await page.emulateMedia({ colorScheme: "dark" });
  const { violations } = await new AxeBuilder({ page }).withRules(["color-contrast"]).analyze();
  await page.emulateMedia({ colorScheme: "light" });
  expect(violations.flatMap((v) => v.nodes.map((n) => n.target))).toEqual([]);
}

// The page takes the outcome out of its address once shown, so the outcome itself tells that an action finished.
async function expectOutcome(text: string) {
  const status = page.getByRole("status").filter({ hasText: text });
  await status.waitFor();
  // The browser applies autofocus when it next renders, which can be after the element is there.
  await expect.poll(() => status.evaluate((el) => el === document.activeElement)).toBe(true);
}

async function tabTo(control: Locator) {
  const focused = () => control.evaluate((el) => el === document.activeElement);
  for (let i = 0; i < 30 && !(await focused()); i++) {
    await page.keyboard.press("Tab");
    expect(await page.evaluate(() => {
      const { outlineStyle, outlineWidth } = getComputedStyle(document.activeElement!);
      return outlineStyle !== "none" && parseFloat(outlineWidth) > 0;
    }), "the focused element has an outline").toBe(true);
  }
  expect(await focused()).toBe(true);
}

const giveAna = (role: Role) => db.execute(sql`insert into space_roles (space_id, user_id, role) values (1, 'ana', ${role})`);

// Serves an app that signs in with GitHub, and answers in GitHub's place: it signs in as github.account, and the
// redirect to GitHub goes straight to the callback.
async function withGitHub(
  app: (request: Request, origin: string) => Response | Promise<Response>,
  run: (origin: string, github: { account: { id: number; login: string }; askedToChoose: (string | null)[] }) => Promise<void>,
) {
  const github = { account: { id: 1, login: "Beto" }, askedToChoose: [] as (string | null)[] };
  vi.stubGlobal("fetch", async (input: string | URL | Request) => {
    const { pathname } = new URL(new Request(input).url);
    const email = `${github.account.login}@example.com`;
    if (pathname === "/login/oauth/access_token") return Response.json({ access_token: "gho_test", token_type: "bearer" });
    return Response.json(pathname === "/user" ? { ...github.account, name: github.account.login, email, created_at: "2020-01-01T00:00:00Z", public_repos: 3 } : [{ email, primary: true, verified: true }]);
  });
  const server = serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request) => {
      const response = await app(request, new URL(request.url).origin);
      const to = response.headers.get("location");
      if (!to?.startsWith("https://github.com/")) return response;
      const asked = new URL(to).searchParams;
      github.askedToChoose.push(asked.get("prompt"));
      const headers = new Headers(response.headers);
      headers.set("location", `${new URL(asked.get("redirect_uri")!).pathname}?${new URLSearchParams({ code: "test", state: asked.get("state")! })}`);
      return new Response(null, { status: 303, headers });
    },
  });
  try {
    await new Promise((resolve) => server.once("listening", resolve));
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, github);
  } finally {
    vi.unstubAllGlobals();
    await new Promise((resolve) => server.close(resolve));
  }
}

// Serves the web app to Ana, a member of the first space with these roles. The server of the other tests has no login.
async function asAna(own: Role[], run: (origin: string) => Promise<void>, sendEmail: SendEmail = async () => {}, log: Log = failOnLog, memberLimit?: MemberLimit) {
  await db.insert(users).values({ id: "ana", name: "Ana", email: "ana@example.com" });
  await db.execute(sql`insert into space_members (space_id, user_id) values (1, 'ana')`);
  for (const role of own) await giveAna(role);
  const app = new Hono<WebEnv>();
  app.use(async (c, next) => {
    c.set("person", { login: "Ana", userId: "ana" });
    await next();
  });
  app.route("/", createWebApp({ reachOf: (p) => reachOf(db, p, "web", undefined, undefined, memberLimit), log, canSignOut: true, preferences: preferenceStore(db), sendEmail }));
  const server = serve({ hostname: "127.0.0.1", port: 0, fetch: app.fetch });
  try {
    await new Promise((resolve) => server.once("listening", resolve));
    await run(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const account = () => {
  const sent: string[] = [];
  return withGitHub(
    (request, origin) => createApp({ db, log: (event, context) => void (event === "account.deleted" || failOnLog(event, context)), signIn: { baseUrl: origin, secret: "test-secret-not-for-production-0123456789abcdef", github: { clientId: "id", clientSecret: "secret" }, allowedGithubIds: new Set(["1"]) }, sendEmail: async (email) => void sent.push(email.text) }).fetch(request),
    async (origin) => {
      await page.goto(`${origin}/sign-in`);
      await page.getByRole("button", { name: /GitHub/ }).click();
      await page.waitForURL(`${origin}/`);
      // What this browser kept for someone else, whose session ended without a sign-out, is dropped.
      await page.evaluate(() => Object.assign(localStorage, { owner: "someone-else", theme: "dark" }));
      await page.reload();
      expect(await page.evaluate(() => [localStorage.theme ?? "", document.documentElement.dataset.theme])).toEqual(["", ""]);
      // The same for what was kept before the browser named anyone.
      await page.evaluate(() => { localStorage.removeItem("owner"); localStorage.theme = "dark"; });
      await page.reload();
      expect(await page.evaluate(() => [localStorage.theme ?? "", document.documentElement.dataset.theme])).toEqual(["", ""]);
      const [user] = await db.select({ id: users.id }).from(users);
      for (const [path, control] of [["/account", "Download my data"], ["/settings/space", "Download this space"]] as const) {
        await db.execute(sql`insert into space_members (space_id, user_id) values (1, ${user!.id}) on conflict do nothing`);
        await db.execute(sql`insert into space_roles (space_id, user_id, role) values (1, ${user!.id}, 'administers') on conflict do nothing`);
        await expectAccessible(path, origin);
        await tabTo(page.getByRole("link", { name: control }));
        const saved = page.waitForEvent("download");
        await page.keyboard.press("Enter");
        expect((await saved).suggestedFilename()).toMatch(/^rulark-.+\.json$/);
      }
      await db.execute(sql`insert into users (id, name, email) values ('other', 'Ana', 'ana@example.com')`);
      await db.execute(sql`insert into space_members (space_id, user_id) values (1, 'other')`);
      // Refused: only the person administers a space. Then a link that no longer works.
      await expectAccessible("/account/delete", origin);
      await page.getByRole("alert").filter({ hasText: "the only person who administers" }).waitFor();
      await db.execute(sql`insert into space_roles (space_id, user_id, role) values (1, 'other', 'administers')`);
      await expectAccessible(`/account/delete?token=${"0".repeat(64)}`, origin);
      await page.getByRole("alert").filter({ hasText: "no longer valid" }).waitFor();
      // A blocked person deletes the account from the page that refuses them everything else.
      await setPersonBlocked(db, "Beto", true);
      await expectAccessible("/account", origin);
      await expectAccessible("/", origin);
      await tabTo(page.getByRole("link", { name: "Delete my account" }));
      await page.keyboard.press("Enter");
      await page.getByRole("button", { name: "Email me the link to delete my account" }).waitFor();
      await expectNoViolations();
      await tabTo(page.getByRole("button", { name: "Email me the link to delete my account" }));
      await page.keyboard.press("Enter");
      await expectOutcome("Rulark sent a link");
      await expectNoViolations();
      const link = new URL(/https?:\S+/.exec(sent[0]!)![0]);
      await expectAccessible(link.pathname + link.search, origin);
      await tabTo(page.getByRole("button", { name: "Delete my account" }));
      await page.keyboard.press("Enter");
      await expectOutcome("Your account was deleted.");
      await expectNoViolations();
    },
  );
};

// Opening every form at once is not possible: they close each other.
async function openAll() {
  await page.locator("details").evaluateAll((all) => all.forEach((d) => { d.removeAttribute("name"); d.setAttribute("open", ""); }));
}

describe("web app accessibility", { timeout: 15_000 }, () => {
  it("RULARK-105 v1: shows alpha beside the symbol on the list and on single pages, down to 320 px", async () => {
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 640 });
      for (const path of ["/", "/settings/products/SHOP"]) {
        await page.goto(base + path);
        await page.getByRole("link", { name: "Rulark alpha: all Rules" }).getByText("alpha", { exact: true }).waitFor();
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      }
    }
  });

  it("has no axe violations on the pages of the downloads and of deleting the account, used with the keyboard alone (RULARK-218 v2, RULARK-219 v1, RULARK-220 v1)", { timeout: 30_000 }, async () => {
    await account();
  });

  it("has no axe violations on the list, empty and with Rules", async () => {
    await expectAccessible("/");
    await createRule(db, { product: "SHOP", area: "Rules", sentence: "Only a person approves a Rule." });
    await approvePending(db, (await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Totals include tax." })).id);
    // Area names are free text; one with a space must not share an accessible name with another.
    await createRule(db, { product: "SHOP", area: "Checkout flow", sentence: "See https://example.com/a/very/long/path/that/must/wrap/at/320px" });
    const change = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Before.", examples: ["Given X, when Y, then Z."], reason: "Why." });
    await approvePending(db, change.id);
    await changeRule(db, change.id, { changeReason: "Because.", sentence: "After." });
    await askQuestion(db, change.id, { version: 1, by: "Beto", reason: "Why this?" });
    await askQuestion(db, change.id, { version: 2, by: "Beto", reason: "Why this?" });
    const aside = { by: "Beto", reason: "Not now." };
    await moveRule(db, (await createRule(db, { product: "SHOP", area: "Rules", sentence: "Later." })).id, "put_in_icebox", aside);
    await moveRule(db, (await createRule(db, { product: "SHOP", area: "Rules", sentence: "Never." })).id, "archive", aside);
    await rules.setRefinement(db, change.id, true, { by: "Beto", via: "asked" });
    await expectAccessible("/?refinement=marked");
    await expectAccessible(`/rules/${change.id}`);
    await expectAccessible(`/rules/${change.id}?result=marked`);
    const setAside = (await createRule(db, { product: "SHOP", area: "Rules", sentence: "Set aside." })).id;
    await moveRule(db, setAside, "archive", { by: "Beto", reason: "Not now." });
    await expectAccessible(`/rules/${setAside}`);
    await expectAccessible("/");
    await openAll();
    await expectNoViolations();
    await expectContrastInDark();
    await expectAccessible("/?q=nothing");
    await page.setViewportSize({ width: 375, height: 740 });
    await expectAccessible("/");
  });

  it("has no axe violations where actions of an agent, and actions with no origin recorded, show how they came (RULARK-104 v2)", async () => {
    const written = (sentence: string, via: "step" | "unasked") => rules.createRule(db, { product: "SHOP", area: "Rules", sentence }, { by: "Beto", via });
    const { id } = await written("Refunds take 5 days.", "unasked");
    await rules.askQuestion(db, id, { version: 1, by: "Beto", via: "step", reason: "Working days?" });
    await askQuestion(db, id, { version: 1, by: "Beto", reason: "Since when?" });
    await db.execute(sql`update space_1.version_questions set asked_via = null where asked_via = 'web'`);
    await rules.moveRule(db, (await written("Gift cards expire.", "step")).id, "put_in_icebox", { by: "Beto", via: "unasked", reason: "Later." });
    await expectAccessible("/");
    await expectAccessible(`/rules/${id}`);
    await expectContrastInDark();
    await page.setViewportSize({ width: 320, height: 740 });
    await expectAccessible(`/rules/${id}`);
  });

  it("has no axe violations on the members, and changes roles with the keyboard alone", async () => {
    await expectAccessible("/settings/members");
    await page.getByText("Nobody signs in to this Rulark").waitFor();
    for (const login of ["Ana", "Beto"]) await db.insert(users).values({ id: login, name: login, email: `${login}@example.com` });
    await db.execute(sql`insert into space_members (space_id, user_id) select 1, id from users`);
    await db.execute(sql`insert into space_roles (space_id, user_id, role, given_by) values (1, 'Beto', 'administers', null), (1, 'Beto', 'writes', 'Ana')`);
    await expectAccessible("/settings/members");
    await expectContrastInDark();
    await tabTo(page.getByLabel("Change roles of Ana"));
    await page.keyboard.press("Enter");
    await tabTo(page.getByRole("checkbox", { name: "Approves" }).first());
    await page.keyboard.press("Space");
    await expectNoViolations();
    await tabTo(page.getByRole("button", { name: "Save roles of Ana" }));
    await page.keyboard.press("Enter");
    await expectOutcome("The roles of Ana are saved.");
    await tabTo(page.getByLabel("Change roles of Beto"));
    await page.keyboard.press("Enter");
    await tabTo(page.getByRole("group", { name: "Roles of Beto" }).getByRole("checkbox", { name: "Administers" }));
    await page.keyboard.press("Space");
    await tabTo(page.getByRole("button", { name: "Save roles of Beto" }));
    await page.keyboard.press("Enter");
    await expectOutcome("Beto is the only person with the Administers role.");
    await expectNoViolations();
    await page.setViewportSize({ width: 320, height: 740 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  });

  it("has no axe violations on deleting a space, and schedules, cancels and deletes it with the keyboard alone (RULARK-054 v3, RULARK-055 v1)", { timeout: 60_000 }, async () => {
    let token = "";
    const press = async (control: Locator) => {
      await tabTo(control);
      await page.keyboard.press("Enter");
    };
    const openLink = async (origin: string) => {
      await page.context().addCookies([{ name: "rulark_deletion", value: token, url: `${origin}/delete-space` }]);
      await expectAccessible("/delete-space", origin);
    };
    await asAna(
      ["administers"],
      async (origin) => {
        await createRule(db, { product: "SHOP", area: "Rules", sentence: "Only a person approves a Rule." });
        await expectAccessible("/settings/space", origin);
        await press(page.getByText("Delete Rulark", { exact: true }));
        await expectNoViolations();
        await press(page.getByRole("button", { name: "Email me the link to delete Rulark" }));
        await expectOutcome("Rulark sent a link to ana@example.com.");
        await openLink(origin);
        await press(page.getByRole("button", { name: "Schedule the deletion of Rulark" }));
        await expectOutcome("Rulark takes no changes now");
        await expectAccessible("/rules/SHOP-001", origin);
        await page.getByText("This space is being deleted").waitFor();
        await expectContrastInDark();
        await expectAccessible("/settings/space", origin);
        await press(page.getByRole("button", { name: "Cancel the deletion" }));
        await expectOutcome("The deletion is canceled.");
        await expectAccessible("/settings/space", origin);
        await expectAccessible("/delete-space", origin);
        await page.getByRole("heading", { name: "Link not valid" }).waitFor();
        await page.goto(`${origin}/settings/space`);
        // Scheduled again, for the form that deletes now.
        await press(page.getByText("Delete Rulark", { exact: true }));
        await press(page.getByRole("button", { name: "Email me the link to delete Rulark" }));
        await expectOutcome("Rulark sent a link to ana@example.com.");
        await openLink(origin);
        await press(page.getByRole("button", { name: "Schedule the deletion of Rulark" }));
        await expectOutcome("Rulark takes no changes now");
        await page.goto(`${origin}/settings/space`);
        await press(page.getByText("Delete now, without waiting"));
        await expectNoViolations();
        await tabTo(page.getByLabel("Type Rulark to delete it now"));
        await page.keyboard.type("Rulark");
        await press(page.getByRole("button", { name: "Email me the link" }));
        await expectOutcome("Rulark sent a link to ana@example.com.");
        await openLink(origin);
        await page.getByRole("button", { name: "Erase Rulark now" }).waitFor();
        // The last button is pressed on a space of its own, because the other tests need this one.
        const { id } = await newSpace(db, "Globex", "globex-founder");
        const [ana] = await db.select({ id: users.id }).from(users).where(eq(users.email, "ana@example.com"));
        await db.insert(spaceMembers).values({ spaceId: id, userId: ana!.id });
        await db.insert(spaceRoles).values({ spaceId: id, userId: ana!.id, role: "administers" });
        await page.goto(`${origin}/settings/space?space=${id}`);
        await press(page.getByText("Delete Globex", { exact: true }));
        await press(page.getByRole("button", { name: "Email me the link to delete Globex" }));
        await expectOutcome("Rulark sent a link to ana@example.com.");
        await openLink(origin);
        await press(page.getByRole("button", { name: "Schedule the deletion of Globex" }));
        await expectOutcome("Globex takes no changes now");
        await page.goto(`${origin}/settings/space?space=${id}`);
        await press(page.getByText("Delete now, without waiting"));
        await tabTo(page.getByLabel("Type Globex to delete it now"));
        await page.keyboard.type("Globex");
        await press(page.getByRole("button", { name: "Email me the link" }));
        await expectOutcome("Rulark sent a link to ana@example.com.");
        await openLink(origin);
        await press(page.getByRole("button", { name: "Erase Globex now" }));
        await expectOutcome("Everything in Globex is erased.");
        await expectNoViolations();
        await page.setViewportSize({ width: 320, height: 740 });
        await expectAccessible("/settings/space", origin);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      },
      async (email) => void (token = /token=([0-9a-f]+)/.exec(email.text)?.[1] ?? token),
      (event) => expect(event).toBe("space.erased"),
    );
  });

  it("has no axe violations on the invites, and invites, cancels, removes and leaves with the keyboard alone", { timeout: 30_000 }, async () => {
    await asAna(["administers"], async (origin) => {
      await db.insert(users).values({ id: "bruno", name: "Bruno", email: "bruno@example.com" });
      await db.execute(sql`insert into space_members (space_id, user_id) values (1, 'bruno')`);
      await db.execute(sql`insert into space_roles (space_id, user_id, role) values (1, 'bruno', 'administers')`);
      await expectAccessible("/settings/members", origin);
      const press = async (control: Locator) => {
        await tabTo(control);
        await page.keyboard.press("Enter");
      };
      await press(page.getByText("Invite a person"));
      await expectNoViolations();
      await tabTo(page.getByLabel("Email, if Rulark should send the link"));
      await page.keyboard.type("lead@example.com");
      await press(page.getByRole("button", { name: "Make the invite" }));
      await expectOutcome("The invite is on its way to lead@example.com.");
      await expectNoViolations();
      await expectContrastInDark();
      const link = new URL(await page.getByLabel("Invite link").inputValue());
      expect(new URL(page.url()).pathname).toBe("/settings/members");
      await press(page.getByRole("button", { name: "Cancel the invite to lead@example.com" }));
      await expectOutcome("The invite is cancelled");
      await press(page.getByText("Invite a person"));
      await tabTo(page.getByRole("radio", { name: "The whole space" }));
      await page.keyboard.press("ArrowDown");
      await tabTo(page.getByRole("checkbox", { name: "Bookshop" }));
      await page.keyboard.press("Space");
      await press(page.getByRole("button", { name: "Make the invite" }));
      await page.getByText("only on Bookshop").waitFor();
      await page.goto(`${origin}/settings/products/SHOP`);
      await press(page.getByLabel("Change roles of Bruno on Bookshop"));
      const onBookshop = page.getByRole("group", { name: "Roles of Bruno on Bookshop" });
      await tabTo(onBookshop.getByRole("checkbox", { name: "Builds" }));
      await page.keyboard.press("Space");
      await expectNoViolations();
      await expectContrastInDark();
      await press(page.getByRole("button", { name: "Save roles of Bruno on Bookshop" }));
      await expectOutcome("The roles of Bruno are saved.");
      await expectNoViolations();
      // The person unticks only Included.
      await press(page.getByLabel("Change roles of Bruno on Bookshop"));
      const saved = page.getByRole("group", { name: "Roles of Bruno on Bookshop" });
      const included = page.getByRole("checkbox", { name: /^Included/ });
      await tabTo(included);
      await page.keyboard.press("Space");
      await press(page.getByRole("button", { name: "Save roles of Bruno on Bookshop" }));
      await page.getByText("untick their roles on it too").waitFor();
      await expectNoViolations();
      await tabTo(saved.getByRole("checkbox", { name: "Builds" }));
      await page.keyboard.press("Space");
      await press(page.getByRole("button", { name: "Save roles of Bruno on Bookshop" }));
      await expectOutcome("Bruno is no longer included in Bookshop.");
      await expectNoViolations();
      // The form that names neither the whole space nor a product.
      await page.goto(`${origin}/settings/members`);
      await press(page.getByText("Invite a person"));
      await tabTo(page.getByRole("radio", { name: "The whole space" }));
      await page.keyboard.press("ArrowDown");
      await press(page.getByRole("button", { name: "Make the invite" }));
      await page.getByText("Say what the person gets access to").waitFor();
      await expectNoViolations();
      await page.goto(`${origin}/settings/members`);
      await press(page.getByLabel("Remove Bruno"));
      await expectNoViolations();
      await press(page.getByRole("button", { name: "Remove Bruno" }));
      await expectOutcome("Bruno is no longer in this space.");
      await press(page.getByText("Leave the space"));
      await press(page.getByRole("button", { name: "Leave Rulark" }));
      await expectOutcome("You did not leave");
      await expectNoViolations();
      await page.setViewportSize({ width: 320, height: 740 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

      // The cancelled link, and then an open one, for Ana after she left.
      const { token } = await makeInvite(db, 1, { roles: ["builds"], products: null, email: null, by: "ana" });
      await db.execute(sql`delete from space_members where user_id = 'ana'`);
      for (const [opened, heading] of [[link.searchParams.get("token")!, "Invite not valid"], [token, "Join the space Rulark?"]] as const) {
        await page.context().addCookies([{ name: INVITE_COOKIE, value: opened, url: `${origin}/join` }]);
        await expectAccessible("/join", origin);
        await page.getByRole("heading", { name: heading }).waitFor();
      }
      // The link closes while the page is open.
      await db.execute(sql`update space_invites set closed_at = now()`);
      await press(page.getByRole("button", { name: "Join Rulark" }));
      await expectOutcome("This invite is no longer valid. Ask the person who sent it for a new one.");
      await expectNoViolations();
      await expectContrastInDark();
      await db.execute(sql`update space_invites set closed_at = null where id = (select max(id) from space_invites)`);
      await expectAccessible("/join", origin);
      await press(page.getByRole("button", { name: "Join Rulark" }));
      await expectOutcome("You are in Rulark");
      await expectNoViolations();
      // A member opens an invite that gives a role they do not have.
      await db.execute(sql`insert into space_members (space_id, user_id) values (1, 'bruno') on conflict do nothing`);
      await db.execute(sql`insert into space_roles (space_id, user_id, role) values (1, 'bruno', 'administers') on conflict do nothing`);
      const more = await makeInvite(db, 1, { roles: ["approves"], products: null, email: null, by: "bruno" });
      await page.context().addCookies([{ name: INVITE_COOKIE, value: more.token, url: `${origin}/join` }]);
      await expectAccessible("/join", origin);
      await press(page.getByRole("button", { name: "Add to my roles" }));
      await expectOutcome("You are in Rulark");
      const some = await makeInvite(db, 1, { roles: [], products: [1], email: null, by: "bruno" });
      await db.execute(sql`delete from space_members where user_id = 'ana'`);
      await page.context().addCookies([{ name: INVITE_COOKIE, value: some.token, url: `${origin}/join` }]);
      await expectAccessible("/join", origin);
      await page.getByText("In some products of this space").waitFor();
      await db.execute(sql`insert into space_members (space_id, user_id) values (1, 'ana')`);
      await page.goto(`${origin}/settings/members`);
      await press(page.getByText("Leave the space"));
      await press(page.getByRole("button", { name: "Leave Rulark" }));
      await expectOutcome("You and your agents no longer see");
    });
  });

  it("has no axe violations where a space is full, on the members page and on the page of an invite (CLOUD-016, CLOUD-035)", async () => {
    let most = 3;
    await asAna(["administers"], async (origin) => {
      await expectAccessible("/settings/members", origin);
      await page.getByText("This space has 1 of 3 people.").waitFor();
      const { token } = await makeInvite(db, 1, { roles: [], products: null, email: null, by: "ana" });
      await db.execute(sql`delete from space_members where user_id = 'ana'`);
      await page.context().addCookies([{ name: INVITE_COOKIE, value: token, url: `${origin}/join` }]);
      await expectAccessible("/join", origin);
      // The space fills while the page is open.
      most = 0;
      await tabTo(page.getByRole("button", { name: "Join Rulark" }));
      await page.keyboard.press("Enter");
      await expectOutcome("This space is full");
      await expectNoViolations();
      await expectAccessible("/join", origin);
      await page.getByRole("heading", { name: "You cannot join Rulark now" }).waitFor();
    }, async () => {}, failOnLog, () => ({ most, more: "" }));
  });

  it("has no axe violations on adding a person to a product, reached from the list with the keyboard alone", async () => {
    await asAna(["administers"], async (origin) => {
      await db.insert(users).values({ id: "bruno", name: "Bruno", email: "bruno@example.com" });
      await db.execute(sql`insert into space_members (space_id, user_id) values (1, 'bruno')`);
      await db.execute(sql`update products set restricted = true`);
      const press = async (control: Locator) => {
        await tabTo(control);
        await page.keyboard.press("Enter");
      };
      await page.goto(origin);
      await press(page.getByRole("link", { name: "Settings", exact: true }));
      await page.getByRole("heading", { level: 1, name: "Members of Rulark" }).waitFor();
      await press(page.getByRole("navigation", { name: "Settings" }).getByRole("link", { name: "Bookshop" }));
      await page.getByRole("heading", { level: 1, name: "Bookshop" }).waitFor();
      await press(page.getByText("Add a person to Bookshop"));
      await expectNoViolations();
      await tabTo(page.getByLabel("Member"));
      await page.keyboard.type("Bruno");
      // Someone else adds them meanwhile, so the page refuses.
      await db.execute(sql`insert into product_members (space_id, user_id, product_id) select 1, 'bruno', id from space_1.products`);
      await press(page.getByRole("button", { name: "Add to Bookshop" }));
      await page.getByText("changed after you opened this page").waitFor();
      await expectNoViolations();
      await expectContrastInDark();
      await db.execute(sql`delete from product_members`);
      await page.goto(`${origin}/settings/products/SHOP`);
      await press(page.getByText("Add a person to Bookshop"));
      await tabTo(page.getByLabel("Member"));
      await page.keyboard.type("Bruno");
      await press(page.getByRole("button", { name: "Add to Bookshop" }));
      await expectOutcome("The roles of Bruno are saved.");
      await expectNoViolations();
    });
  });

  it("has no axe violations on the Rule page in each state", async () => {
    const rule = await createRule(db, {
      product: "SHOP",
      area: "Rules",
      sentence: "Only a person approves a Rule.",
      examples: ["Given SHOP-001 is pending, when the agent calls MCP, then no tool approves it."],
      reason: "Approval is the PO's decision.",
    });
    await expectAccessible(`/rules/${rule.id}`);
    await approvePending(db, rule.id, "Beto");
    await expectAccessible(`/rules/${rule.id}?result=approved`);
    await expectAccessible(`/rules/${rule.id}?result=nothing-to-approve`);
    await changeRule(db, rule.id, { changeReason: "Because.", sentence: "Only a person approves a Rule, in the web app.", examples: ["Given X, when Y, then Z."], reason: null });
    await expectAccessible(`/rules/${rule.id}`);
    await expectAccessible(`/rules/${rule.id}?result=pending-changed`);
    await expectContrastInDark();
    await changeRule(db, rule.id, { changeReason: "Because.", examples: ["Given Z, when Y, then X.", "Given X, when Y, then Z."] });
    await expectAccessible(`/rules/${rule.id}`);
    await approvePending(db, rule.id, "Beto");
    await expectAccessible(`/rules/${rule.id}?result=approved`);
    await changeRule(db, rule.id, { changeReason: "Because.", sentence: "A change nobody wants." });
    await withdrawPending(db, rule.id, { by: "Beto", reason: "Not wanted." });
    await expectAccessible(`/rules/${rule.id}`);
  });

  it("has no axe violations on the list and the Rule page with marks, current and Outdated", async () => {
    const ids: string[] = [];
    for (const sentence of ["Refunds take 5 days.", "Totals include tax."]) ids.push((await approvePending(db, (await createRule(db, { product: "SHOP", area: "Checkout", sentence })).id)).id);
    await connect(db);
    await send(
      db,
      {
        pullRequests: [{ number: 12, mergedAt: "2026-12-20T10:00:00Z", description: `Implements ${ids[0]} v1, ${ids[1]} v1` }],
        deployment: { id: 501, pullRequests: [12] },
        tests: ids.map((id) => ({ name: `${id} v1`, passed: true })),
      },
    );
    await changeRule(db, ids[0]!, { changeReason: "Faster.", sentence: "Refunds take 2 days." });
    await approvePending(db, ids[0]!);
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 740 });
      for (const path of ["/", `/rules/${ids[0]}`, `/rules/${ids[1]}`]) {
        await expectAccessible(path);
        await expectContrastInDark();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      }
    }
  });

  it("has no axe violations on the Rule page with questions, Deltas and moves, and on the error pages", async () => {
    const by = "Beto";
    const rule = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Draft." });
    await moveRule(db, rule.id, "archive", { by, reason: "Not wanted." });
    await expectAccessible(`/rules/${rule.id}?result=archive`);
    await moveRule(db, rule.id, "unarchive", { by, reason: "Wanted." });
    await approvePending(db, rule.id);
    await takeDelta(db, rule.id, { version: 1, by });
    await releaseDelta(db, rule.id, { version: 1, by, reason: "Later." });
    const asked = await askQuestion(db, rule.id, { version: 1, by, reason: "Really?" });
    await answerQuestion(db, rule.id, { question: asked.approved!.questions[0]!.id, by, answer: "Yes." });
    await changeRule(db, rule.id, { changeReason: "Because.", sentence: "Better." });
    await askQuestion(db, rule.id, { version: 2, by, reason: "Sure?" });
    await changeRule(db, rule.id, { changeReason: "Because.", sentence: "Best." });
    await expectAccessible(`/rules/${rule.id}`);
    await openAll();
    await expectNoViolations();
    await expectContrastInDark();
    await expectAccessible("/rules/SHOP-999");
    await expectAccessible("/nope");
  });

  it("has no axe violations on the pages of products and on the list with several products", { timeout: 40_000 }, async () => {
    await createRule(db, { product: "SHOP", area: "Rules", sentence: "Totals include tax." });
    await registerProduct(db, { name: "Mail", prefix: "MAIL" });
    await createRule(db, { product: "MAIL", area: "Rules", sentence: "Mail goes out." });
    await registerProduct(db, { name: "Maps", prefix: "MAPS" });
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 740 });
      for (const path of ["/settings/products/MAIL?saved=MAIL", "/settings/space", "/settings/new-product", "/", "/?product=MAIL", "/?product=MAPS", "/rules/MAIL-001"]) {
        await expectAccessible(path);
        await expectContrastInDark();
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      }
    }
  });

  it("has no axe violations on the page of a product with its forms open or refused, and moves the focus to the refused field", async () => {
    await registerProduct(db, { name: "Mail", prefix: "MAIL" });
    await connect(db);
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 740 });
      await page.goto(`${base}/settings/products/MAIL`);
      await openAll();
      await expectNoViolations();
      await page.locator("#MAIL-repository").fill("shop");
      await page.keyboard.press("Enter");
      await page.getByText("Write the repository as owner/name").waitFor();
      await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe("MAIL-repository");
      await expectNoViolations();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.goto(`${base}/settings/new-product`);
      await page.locator("#new-name").fill("Other");
      await page.locator("#new-prefix").fill("shop");
      await page.keyboard.press("Enter");
      await page.getByText("Bookshop has the prefix SHOP.").waitFor();
      await expect.poll(() => page.evaluate(() => document.activeElement?.id)).toBe("new-prefix");
      await expectNoViolations();
      await expectContrastInDark();
    }
  });

  it("has no axe violations on the error page", async () => {
    const broken = start({ databaseUrl: "postgres://postgres:postgres@127.0.0.1:1/none", port: 0 });
    await new Promise((resolve) => broken.server.once("listening", resolve));
    await expectAccessible("/", `http://127.0.0.1:${(broken.server.address() as AddressInfo).port}`);
    await broken.stop();
  });

  it("announces that the space is blocked after a form, with a way out by keyboard (RULARK-035 v3)", async () => {
    await asAna(["administers"], async (origin) => {
      await expectAccessible("/settings/space", origin);
      await setSpaceBlocked(db, "1", true);
      try {
        await tabTo(page.getByText("Rename the space", { exact: true }));
        await page.keyboard.press("Enter");
        await page.getByLabel("Name of the space").fill("Other");
        await page.keyboard.press("Enter");
        await expectOutcome("blocked the space");
        await expectNoViolations();
        // The announcement has the focus, and the way home comes before it.
        await page.keyboard.press("Shift+Tab");
        expect(await page.getByRole("link", { name: "Rulark alpha: all Rules" }).evaluate((el) => el === document.activeElement)).toBe(true);
        await page.keyboard.press("Enter");
        await page.getByRole("heading", { name: "Space blocked" }).waitFor();
      } finally {
        await setSpaceBlocked(db, "1", false);
      }
    });
  });

  it("has no axe violations on the sign-in pages of the Workers entry", async () => {
    // The Node server has no sign-in, so these pages are rendered on their own.
    for (const html of [
      SignInPage({ oauthQuery: undefined, next: "/", notice: undefined }),
      SignInPage({ oauthQuery: "sig=x", next: "/", notice: "failed" }),
      NotAllowedPage({ next: "/" }),
      RefusalPage({ sent: true, title: "Too many requests", message: "Nothing was changed. Try again in 12 seconds." }),
      RefusalPage({ sent: true, title: "Space blocked", message: "The operator of this Rulark blocked the space Acme. Nothing was deleted." }),
      ConsentPage({ clientName: "Claude Code", redirectHost: "127.0.0.1:33418", login: "BetoFrega", oauthQuery: "sig=x", spaces: [{ id: 1, name: "Acme" }, { id: 2, name: "Globex" }], unticked: true }),
      AgentsPage({ agents: [{ clientId: "a", name: "Claude Code", since: new Date(0), spaces: [{ id: 1, name: "Acme" }] }], canceled: "Claude Code" }),
      AgentsPage({ agents: [] }),
      ConsentPage({ clientName: "Claude Code", redirectHost: "127.0.0.1:33418", login: "BetoFrega", oauthQuery: "sig=x", spaces: [] }),
    ]) {
      await page.setContent(String(html));
      await expectNoViolations();
    }
  });

  it("has no axe violations in the documentation, which a keyboard reaches from the list (RULARK-275 v1)", async () => {
    await expectAccessible("/");
    const link = page.locator(".top > .docs");
    await tabTo(link);
    const [docs] = await Promise.all([page.context().waitForEvent("page"), page.keyboard.press("Enter")]);
    await docs.waitForURL(/\/docs$/);
    await docs.close();
    await expectAccessible("/docs");
    await expectAccessible("/docs/how-to/see-what-is-built");
  });

  describe("waitlist of Rulark Cloud", () => {
    const sent: { text: string }[] = [];
    const env = {
      HYPERDRIVE: { connectionString: databaseUrl() },
      RATE_LIMIT_OPEN_ROUTES: { limit: async () => ({ success: true }) },
      PERSON_LIMIT: { idFromName: (name: string) => name, get: () => ({ fetch: async () => new Response("0") }) },
      BETTER_AUTH_SECRET: "test-secret-not-for-production-0123456789abcdef",
      GITHUB_CLIENT_ID: "test-github-client-id",
      GITHUB_CLIENT_SECRET: "test-github-client-secret",
      ALLOWED_GITHUB_IDS: "1",
      OPERATOR_GITHUB_ID: "1",
      RULARK_MASTER_KEY: "test-master-key-not-for-production",
      EMAIL_FROM: "rulark@rulark.test",
      EMAIL: { send: async (email: { text: string }) => void sent.push(email) },
    };
    const onRularkCloud = async (run: Parameters<typeof withGitHub>[1]) =>
      withGitHub((request, origin) => cloud.fetch(request, { ...env, BETTER_AUTH_URL: origin }, { waitUntil: () => {} }), run);

    // The outcome of the last action holds the focus, so that a screen reader starts from it.
    const expectFocusedOn = async (text: string) => {
      const outcome = page.getByText(text).first();
      await outcome.waitFor();
      expect(await outcome.evaluate((el) => el.closest("[tabindex]") === document.activeElement)).toBe(true);
    };

    const press = async (control: Locator) => {
      await tabTo(control);
      await page.keyboard.press("Enter");
    };

    // Each state is checked wide, narrow and dark.
    const check = async () => {
      await expectNoViolations();
      await page.setViewportSize({ width: 320, height: 640 });
      await expectNoViolations();
      await expectContrastInDark();
      await page.setViewportSize({ width: 1280, height: 720 });
    };

    it("joins and gives an address by keyboard, with no violation on any page on the way", () =>
      onRularkCloud(async (origin, github) => {
        page.setDefaultTimeout(3000);
        github.account = { id: 2, login: "bruno" };
        await page.goto(`${origin}/waitlist`);
        await check();
        await press(page.getByRole("button", { name: "Join with GitHub" }));
        await page.getByRole("link", { name: "Leave the waitlist" }).waitFor();
        await check();
        const field = page.getByRole("textbox", { name: /address/i });
        await field.fill("not an address");
        await field.evaluate((el) => el.closest("form")!.setAttribute("novalidate", ""));
        await press(page.getByRole("button", { name: "Send me the link" }));
        await expectFocusedOn("That is not an email address.");
        await check();
        await field.fill("bruno@work.example");
        await press(page.getByRole("button", { name: "Send me the link" }));
        await expectFocusedOn("We sent a link to");
        await check();

        await page.goto(/https?:\S+/.exec(sent.at(-1)!.text)![0]);
        await check();
        await press(page.getByRole("button", { name: /Confirm/ }));
        await expectFocusedOn("We will write to bruno@work.example.");
        await check();
        await press(page.getByRole("link", { name: "Continue" }));
        await page.getByRole("heading", { name: "You are on the waitlist" }).waitFor();
        await check();
        await press(page.getByRole("link", { name: "Leave the waitlist" }));
        await page.getByRole("button", { name: "Leave and erase" }).waitFor();
        await check();
        await press(page.getByRole("button", { name: "Leave and erase" }));
        await expectFocusedOn("We erased your place");
        await check();
        await page.goto(`${origin}/email/confirm?token=none`);
        await check();
      }));

    it("erases once a day, with the database the Worker is given, what is due of the waitlist, the spaces and the expired records (CLOUD-042 v1, RULARK-055 v1, RULARK-222 v1)", async () => {
      const { id } = await newSpace(db, "Globex", "globex-founder");
      await db.update(spaces).set({ deletesAt: new Date(0) }).where(eq(spaces.id, id));
      await db.insert(waitlist).values({ githubId: "9", githubLogin: "old", linkCode: "old", joinedAt: new Date(0) });
      await db.insert(emails).values({ githubId: "8", pending: "unopened@example.com", tokenHash: "unopened", sentAt: new Date(0) });
      await cloud.scheduled(undefined, { ...env, BETTER_AUTH_URL: "https://rulark.test" });
      expect(await db.select().from(waitlist)).toEqual([]);
      expect(await db.select().from(spaces).where(eq(spaces.id, id))).toEqual([]);
      expect(await db.select().from(emails).where(eq(emails.pending, "unopened@example.com"))).toEqual([]);
    });

    it("lets a person in by keyboard, with no violation on any page on the way", () =>
      onRularkCloud(async (origin, github) => {
        page.setDefaultTimeout(3000);
        github.account = { id: 2, login: "bruno" };
        await page.goto(`${origin}/waitlist`);
        await page.getByRole("button", { name: "Join with GitHub" }).click();
        await page.getByRole("button", { name: "Use bruno@example.com" }).click();
        const waiting = page.context();

        page = await (await browser.newContext()).newPage();
        await confirm(db, "1", "beto@example.com");
        page.setDefaultTimeout(3000);
        github.account = { id: 1, login: "Beto" };
        await page.goto(`${origin}/operator`);
        await page.getByRole("button", { name: "Sign in with GitHub" }).click();
        await page.getByRole("button", { name: "Let in bruno" }).waitFor();
        await check();
        await press(page.getByRole("button", { name: "Let in bruno" }));
        await page.getByRole("heading", { name: "Let in 1 person?" }).waitFor();
        await check();
        await press(page.getByRole("button", { name: "Let in 1 person" }));
        await expectFocusedOn("Let in 1.");
        await check();
        await page.context().close();

        page = await waiting.newPage();
        await page.goto(`${origin}/waitlist`);
        await page.getByText("You are in").first().waitFor();
        await check();
      }));
  });

  describe("home page of Rulark Cloud", () => {
    const env = {
      HYPERDRIVE: { connectionString: databaseUrl() },
      RATE_LIMIT_OPEN_ROUTES: { limit: async () => ({ success: true }) },
      PERSON_LIMIT: { idFromName: (name: string) => name, get: () => ({ fetch: async () => new Response("0") }) },
      BETTER_AUTH_SECRET: "test-secret-not-for-production-0123456789abcdef",
      RULARK_MASTER_KEY: "test-master-key-not-for-production",
      GITHUB_CLIENT_ID: "test",
      GITHUB_CLIENT_SECRET: "test",
      ALLOWED_GITHUB_IDS: "1",
    };
    // The person who signs in already confirmed an address, so nothing stands before the page asked for.
    const onRularkCloud = async (run: (origin: string) => Promise<void>) => {
      await confirm(db, "1", "beto@example.com");
      await withGitHub((request, origin) => cloud.fetch(request, { ...env, BETTER_AUTH_URL: origin }, { waitUntil: () => {} }), run);
    };

    it("keeps the picked Rules of a space to that space, and clears them on sign out (RULARK-051 v1)", () =>
      onRularkCloud(async (origin) => {
        const create = async (space: string) => {
          await page.goto(`${origin}/spaces/new`);
          await page.getByLabel("Name of the space").fill(space);
          await page.getByRole("button", { name: "Create the space" }).click();
          await expectOutcome(`${space} is created.`);
        };
        await page.goto(`${origin}/sign-in`);
        await page.getByRole("button", { name: "Sign in with GitHub" }).click();
        await page.getByRole("link", { name: "create a space" }).waitFor();
        await create("Acme");
        const [ana] = await db.select({ id: users.id }).from(users);
        const [acme] = await reachOf(db, { login: "ana", userId: ana!.id }, "web").spaces.list();
        const mine = reachOf(db, { login: "ana", userId: ana!.id }, "web", { masterKey: "test-master-key-not-for-production", sealing: true }).in(acme!.id);
        await mine((s) => s.registerProduct({ name: "Mail", prefix: "MAIL" }));
        await mine((s) => s.createRule({ product: "MAIL", area: "A", sentence: "Mail is sent." }));
        await page.goto(origin);
        await page.getByRole("checkbox", { name: /MAIL-001/ }).check();
        await create("Globex");
        expect(await page.locator("#archive [name=id]").count()).toBe(0);
        // On a narrow screen too, where the list takes the place of the open Rule.
        // Tall, so that a stretched row would show.
        await page.setViewportSize({ width: 320, height: 1200 });
        await page.locator(".menu summary").click();
        await page.getByRole("button", { name: "Switch to Acme" }).click();
        await expectOutcome("You are in Acme now.");
        // The message, the counts (RULARK-217) and the list follow each other, with no empty stretch between them.
        const message = (await page.getByRole("status").boundingBox())!;
        const counts = (await page.locator(".queues").boundingBox())!;
        expect(counts.y - message.y - message.height).toBeLessThan(80);
        expect((await page.locator(".filterbar").boundingBox())!.y - counts.y - counts.height).toBeLessThan(120);
        await expectNoViolations();
        expect(new URL(page.url()).pathname).toBe("/");
        await page.locator(".menu summary").click();
        await page.getByRole("button", { name: "Sign out" }).click();
        await page.getByRole("button", { name: "Sign in with GitHub" }).waitFor();
        expect(await page.evaluate(() => sessionStorage.getItem("picks"))).toBeNull();
      }));

    it("creates, switches and renames spaces with the keyboard alone (RULARK-049 v3, RULARK-051 v1)", () =>
      onRularkCloud(async (origin) => {
        const press = async (control: Locator) => {
          await tabTo(control);
          await page.keyboard.press("Enter");
        };
        const name = page.getByLabel("Name of the space");
        const create = async (typed: string) => {
          await page.goto(`${origin}/spaces/new`);
          await tabTo(name);
          await page.keyboard.type(typed);
          await press(page.getByRole("button", { name: "Create the space" }));
        };
        await page.goto(`${origin}/sign-in`);
        await page.getByRole("button", { name: "Sign in with GitHub" }).click();
        await page.getByRole("link", { name: "create a space" }).click();
        await expectNoViolations();
        await create("example.com");
        await page.getByText("A name can have only letters").waitFor();
        await expectNoViolations();
        await create("Acme");
        await expectOutcome("Acme is created.");
        await create("Globex");
        await expectOutcome("Globex is created.");
        await expectNoViolations();
        // Without the message, which takes the focus past the header.
        await page.goto(origin);
        await press(page.locator(".menu summary"));
        await expectNoViolations();
        await press(page.getByRole("button", { name: "Switch to Acme" }));
        await expectOutcome("You are in Acme now.");
        await page.goto(origin);
        await press(page.getByRole("link", { name: "Settings" }));
        await press(page.getByRole("link", { name: "Space", exact: true }));
        await press(page.getByText("Rename the space"));
        await tabTo(name);
        await page.keyboard.press("ControlOrMeta+a");
        await page.keyboard.type("Acme & Co");
        await press(page.getByRole("button", { name: "Save the name" }));
        await expectOutcome("This space is now named Acme & Co.");
        await page.getByText("Rename the space").click();
        await name.fill("example.com");
        await page.getByRole("button", { name: "Save the name" }).click();
        await page.getByText("Nothing was changed: A name can have only letters").waitFor();
        await expectNoViolations();
        await page.setViewportSize({ width: 320, height: 740 });
        await expectAccessible("/spaces/new", origin);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
      }));

    it("has no axe violations on a wide and on a narrow screen", () =>
      onRularkCloud(async (origin) => {
        await expectAccessible("/", origin);
        await page.setViewportSize({ width: 375, height: 740 });
        await expectAccessible("/", origin);
      }));

    it("reflows at 320 px without horizontal scrolling, in its own fonts", () =>
      onRularkCloud(async (origin) => {
        await page.setViewportSize({ width: 320, height: 640 });
        await page.goto(origin);
        expect(await page.evaluate(async () => (await document.fonts.ready).check("16px 'Space Grotesk'"))).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
        // The page clips what overflows, so the header is measured on its own: the brand must not run into the links.
        const brand = (await page.locator(".nav .brand").boundingBox())!;
        const links = (await page.locator(".nav nav").boundingBox())!;
        expect(links.x - (brand.x + brand.width)).toBeGreaterThanOrEqual(16);
      }));

    it("tells added from removed words in forced colors, which drop backgrounds", () =>
      onRularkCloud(async (origin) => {
        await page.emulateMedia({ forcedColors: "active" });
        await page.goto(origin);
        const lines = (tag: string) => page.locator(`.change ${tag}`).evaluateAll((all) => [...new Set(all.map((el) => getComputedStyle(el).textDecorationLine))]);
        expect({ added: await lines("ins"), removed: await lines("del") }).toEqual({ added: ["underline"], removed: ["line-through"] });
      }));

    it("signs in with GitHub with the keyboard, past the sample screen", () =>
      onRularkCloud(async (origin) => {
        await page.goto(origin);
        await tabTo(page.getByRole("link", { name: "Start on Rulark Cloud" }));
        await page.keyboard.press("Enter");
        await tabTo(page.getByRole("button", { name: "Sign in with GitHub" }));
        await page.keyboard.press("Enter");
        await page.getByText("You are signed in as Beto.").waitFor();
      }));

    it("CLOUD-001 v1: shows the home page to a person whose session ended, and asks them to sign in for a filtered list", () =>
      onRularkCloud(async (origin) => {
        await page.goto(`${origin}/sign-in`);
        await page.getByRole("button", { name: "Sign in with GitHub" }).click();
        await page.getByText("You are signed in as Beto.").waitFor();
        await db.execute(sql`delete from sessions`);
        await page.goto(origin);
        await page.getByRole("heading", { name: "What does your product do today?" }).waitFor();
        await page.goto(`${origin}/?q=refund`);
        await page.getByRole("heading", { name: "Sign in to Rulark" }).waitFor();
      }));
  });

  it("lets a person allow an agent in the spaces they tick and cancel it, with the keyboard", () =>
    withGitHub(
      (request, origin) => {
        const signIn = { baseUrl: origin, secret: "test-secret-not-for-production-0123456789abcdef", github: { clientId: "test", clientSecret: "test" }, allowedGithubIds: new Set(["1"]) };
        return createApp({ db, log: failOnLog, signIn }).fetch(request);
      },
      async (origin) => {
        await page.goto(`${origin}/sign-in`);
        await page.getByRole("button", { name: "Sign in with GitHub" }).click();
        await page.getByRole("heading", { name: "You are not in any space" }).waitFor();
        await db.execute(sql`insert into space_members (space_id, user_id) select 1, id from users`);

        const redirectUri = "http://127.0.0.1:33418/callback";
        // Not fetch, which here answers in GitHub's place.
        const registration = await page.request.post(`${origin}/api/auth/oauth2/register`, { data: { client_name: "Test Agent", redirect_uris: [redirectUri], token_endpoint_auth_method: "none" } });
        const { client_id } = (await registration.json()) as { client_id: string };
        const query = { client_id, redirect_uri: redirectUri, response_type: "code", scope: "offline_access", state: "s", code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", code_challenge_method: "S256", resource: `${origin}/mcp` };
        await page.goto(`${origin}/api/auth/oauth2/authorize?${new URLSearchParams(query)}`);
        const allow = page.getByRole("button", { name: "Allow Test Agent" });
        await tabTo(allow);
        await page.keyboard.press("Enter");
        const refused = page.getByRole("alert").filter({ hasText: "Tick at least one space" });
        await refused.waitFor();
        expect(await refused.evaluate((el) => el === document.activeElement)).toBe(true);
        await expectNoViolations();
        await tabTo(page.getByRole("checkbox", { name: "Rulark" }));
        await page.keyboard.press("Space");
        await tabTo(allow);
        // Nothing listens there, as when the app has already closed: the request to it shows that the access went back.
        const back = page.waitForEvent("requestfailed", (request) => request.url().startsWith(`${redirectUri}?code=`));
        await page.keyboard.press("Enter");
        await back;
        await page.waitForURL("chrome-error://chromewebdata/");
        await page.goto(`${origin}/agents`);
        await expectNoViolations();
        await tabTo(page.getByRole("button", { name: /^Cancel the access of Test Agent/ }));
        await page.keyboard.press("Enter");
        await expectOutcome("The access of Test Agent is canceled.");
        await page.getByText("No app has access to your spaces.").waitFor();
        await expectNoViolations();
      },
    ));

  it("lets a person in no space choose another GitHub account or sign out, with the keyboard", () =>
    withGitHub(
      (request, origin) => {
        const signIn = { baseUrl: origin, secret: "test-secret-not-for-production-0123456789abcdef", github: { clientId: "test", clientSecret: "test" }, allowedGithubIds: new Set(["1", "2"]) };
        return createApp({ db, log: failOnLog, signIn }).fetch(request);
      },
      async (origin, github) => {
        const signInAs = async (id: number, login: string) => {
          github.account = { id, login };
          await page.goto(`${origin}/sign-in`);
          await page.getByRole("button", { name: "Sign in with GitHub" }).click();
        };
        const noSpace = page.getByRole("heading", { name: "You are not in any space" });
        const list = page.getByRole("searchbox", { name: "Find by id, text or Area" });
        await signInAs(1, "Beto");
        await noSpace.waitFor();
        await db.execute(sql`insert into space_members (space_id, user_id) select 1, id from users`);
        await page.goto(origin);
        await list.waitFor();

        await signInAs(2, "Ana");
        await noSpace.waitFor();
        await page.getByText("You are signed in as Ana.").waitFor();
        await expectNoViolations();
        await expectContrastInDark();
        await page.setViewportSize({ width: 320, height: 640 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

        page.setDefaultTimeout(3000);
        github.account = { id: 1, login: "Beto" };
        await tabTo(page.getByRole("button", { name: "Choose another GitHub account" }));
        await page.keyboard.press("Enter");
        await list.waitFor();
        expect(github.askedToChoose.at(-1)).toBe("select_account");

        await signInAs(2, "Ana");
        await noSpace.waitFor();
        await tabTo(page.getByRole("button", { name: "Sign out" }));
        await page.keyboard.press("Enter");
        await page.getByRole("heading", { name: "Sign in to Rulark" }).waitFor();
        await page.goto(origin);
        await page.getByRole("heading", { name: "Sign in to Rulark" }).waitFor();
      },
    ));

  it("shows the whole outcome on a small viewport", async () => {
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await createRule(db, { product: "SHOP", area: "Rules", sentence: `Rule number ${i}.`, examples: ["Given X, when Y, then Z."] })).id);
    await page.setViewportSize({ width: 320, height: 640 });
    await page.goto(`${base}/rules/${ids[1]}?result=pending-changed`);
    const box = (await page.getByRole("status").boundingBox())!;
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(640);
  });

  it("reflows at 320 px without horizontal scrolling", async () => {
    const rule = await createRule(db, { product: "SHOP", area: "Rules", sentence: "See https://example.com/a/very/long/path/that/must/wrap/at/320px/without/scrolling" });
    await page.setViewportSize({ width: 320, height: 640 });
    for (const path of ["/", `/rules/${rule.id}`]) {
      await page.goto(base + path);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    }
  });

  it("opens a Rule from the list and goes back with the keyboard alone, announced (RULARK-294 v1)", async () => {
    for (const sentence of ["First.", "Second."]) await createRule(db, { product: "SHOP", area: "Checkout", sentence });
    await page.goto(`${base}/rules/SHOP-001`);
    const row = page.locator("#index").getByRole("link", { name: /SHOP-002/ });
    await tabTo(row);
    await page.keyboard.press("Enter");
    await page.locator("[aria-live]", { hasText: "SHOP-002 opened" }).waitFor();
    expect(await row.evaluate((element) => element === document.activeElement)).toBe(true);
    await expectNoViolations();
    await page.goBack();
    await page.locator("[aria-live]", { hasText: "SHOP-001 opened" }).waitFor();
    expect(await row.evaluate((element) => element === document.activeElement)).toBe(true);
  });

  it("approves Rule after Rule with the button in one place, and ignores the second click of a double click", async () => {
    const examples = Array.from({ length: 12 }, (_, i) => `Given case ${i}, when the PO reads the Rule, then its text is long enough to need scrolling.`);
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) ids.push((await createRule(db, { product: "SHOP", area: "Rules", sentence: `Rule number ${i}.`, examples, reason: "Why." })).id);
    await page.goto(`${base}/rules/${ids[0]}`);

    const approve = (id: string) => page.getByRole("button", { name: `Approve ${id} v1` });
    const first = (await approve(ids[0]!).boundingBox())!;
    await approve(ids[0]!).click();
    await expectOutcome(`${ids[0]} v1 is approved.`);
    const { x, y } = (await approve(ids[1]!).boundingBox())!;
    expect({ x, y }).toEqual({ x: first.x, y: first.y });

    // Hold the page at its first moment, when the second click of a double click arrives.
    await approve(ids[1]!).evaluate((b) => b.getAnimations().forEach((a) => { a.currentTime = 0; a.pause(); }));
    const clickAgain = () => page.mouse.click(first.x + 10, first.y + 10);
    await clickAgain();
    expect((await getRule(db, ids[1]!)).status).toBe("pending");
    await approve(ids[1]!).evaluate((b) => b.getAnimations().forEach((a) => a.finish()));
    await clickAgain();
    await expectOutcome(`${ids[1]} v1 is approved.`);
    expect(new URL(page.url()).search).toBe("");
  });

  it("shows an approval over the page, links the id to the approved Rule, and keeps it until the person does something else (RULARK-223 v1, RULARK-224 v1)", async () => {
    const approved = (await createRule(db, { product: "SHOP", area: "Rules", sentence: "Gift cards expire." })).id;
    const waiting = (await createRule(db, { product: "SHOP", area: "Rules", sentence: "Refunds take 5 days." })).id;
    await page.clock.install();
    await page.goto(`${base}/rules/${approved}`);
    await page.getByRole("button", { name: `Approve ${approved} v1` }).click();

    await expectOutcome(`${approved} v1 is approved.`);
    expect(new URL(page.url()).pathname).toBe(`/rules/${waiting}`);
    const toast = page.getByRole("status").filter({ hasText: approved });
    expect(await toast.evaluate((el) => el.getBoundingClientRect().top)).toBeLessThan(10);
    await expectNoViolations();
    // No time limit, and the keyboard on its link leaves it there.
    await page.clock.fastForward(600_000);
    await page.keyboard.press("Tab");
    await expect.poll(() => toast.getByRole("link", { name: approved }).evaluate((el) => el === document.activeElement)).toBe(true);
    await tabTo(toast.getByRole("button", { name: "Dismiss" }));
    await page.keyboard.press("Enter");
    await toast.waitFor({ state: "detached" });
    expect(await page.evaluate(() => document.activeElement?.id)).toBe("rule");

    // A click on the search it covers reaches the search, and takes it away.
    await page.goto(`${base}/rules/${waiting}`);
    await page.getByRole("button", { name: `Approve ${waiting} v1` }).click();
    await expectOutcome(`${waiting} v1 is approved.`);
    const search = (await page.getByRole("searchbox").boundingBox())!;
    await page.mouse.click(search.x + search.width / 2, search.y + search.height / 2);
    await page.locator(".toast").waitFor({ state: "detached" });
    expect(await page.evaluate(() => document.activeElement?.getAttribute("name"))).toBe("q");
  });

  it("takes the outcome away when the person scrolls by keyboard or by the scrollbar (RULARK-223 v1)", async () => {
    const examples = Array.from({ length: 40 }, (_, i) => `Given case ${i}, when the PO reads it, then the page needs scrolling.`);
    const ids: string[] = [];
    for (let i = 0; i < 2; i++) ids.push((await createRule(db, { product: "SHOP", area: "Rules", sentence: `Rule number ${i}.`, examples })).id);
    const toast = page.locator(".toast");
    const approve = async (id: string) => {
      await page.goto(`${base}/rules/${id}`);
      await page.getByRole("button", { name: `Approve ${id} v1` }).click();
      await expectOutcome(`${id} v1 is approved.`);
    };
    await approve(ids[0]!);
    await page.keyboard.press("PageDown");
    await toast.waitFor({ state: "detached" });
    // The same press scrolls the Rule.
    await expect.poll(() => page.locator("#rule").evaluate((el) => el.scrollTop)).toBeGreaterThan(0);

    // What a drag of the scrollbar does: the page scrolls with no other event.
    await approve(ids[1]!);
    await page.locator("#rule").evaluate((el) => el.scrollBy(0, 200));
    await toast.waitFor({ state: "detached" });
  });

  it("opens an action with the keyboard, sends it and moves focus to the announced outcome", async () => {
    const rule = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Gift cards expire." });
    await page.goto(`${base}/rules/${rule.id}`);
    await tabTo(page.locator("summary").and(page.getByLabel(`Archive: ${rule.id}`)));
    await page.keyboard.press("Enter");
    await expect.poll(() => page.getByLabel(`Why archive ${rule.id}`).evaluate((el) => el === document.activeElement)).toBe(true);
    await page.keyboard.type("Not wanted.");
    await tabTo(page.getByRole("button", { name: `Archive: ${rule.id}` }));
    await page.keyboard.press("Enter");
    await expectOutcome(`${rule.id} is archived.`);
  });

  it("withdraws an approval with the keyboard alone, with no axe violations before or after (RULARK-119 v2)", async () => {
    const { id } = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Refunds take 5 days." });
    await approvePending(db, id);
    await changeRule(db, id, { sentence: "Refunds take 2 days.", changeReason: "Faster." });
    await approvePending(db, id);
    await page.goto(`${base}/rules/${id}`);
    await tabTo(page.locator("summary").and(page.getByLabel(`Withdraw approval: ${id}`)));
    await page.keyboard.press("Enter");
    await expectNoViolations();
    await tabTo(page.getByLabel("Why withdraw the approval of v2?"));
    await page.keyboard.type("Approved by mistake.");
    await tabTo(page.getByRole("button", { name: `Withdraw approval: ${id}` }));
    await page.keyboard.press("Enter");
    await expectOutcome(`The approval of ${id} v2 is withdrawn.`);
    await expectNoViolations();
    await expectContrastInDark();
    for (const width of [1280, 320]) {
      await page.setViewportSize({ width, height: 740 });
      await expectAccessible(`/rules/${id}`);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    // With a newer version waiting, the withdrawn one is a history entry of its own.
    await approvePending(db, id);
    await changeRule(db, id, { sentence: "Refunds take 1 day.", changeReason: "Faster." });
    await withdrawApproval(db, id, { version: 2, by: "Beto", reason: "Wrong." });
    await expectAccessible(`/rules/${id}`);
  });

  it("marks a Rule for refinement, filters the list, and approves once the mark is removed, with the keyboard (RULARK-126 v1, RULARK-139 v1, RULARK-140 v2)", async () => {
    const { id } = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Gift cards expire." });
    await page.goto(`${base}/rules/${id}`);
    await tabTo(page.getByRole("button", { name: `Mark for refinement: ${id}` }));
    await page.keyboard.press("Enter");
    await expectOutcome(`${id} is marked for refinement.`);
    await page.goto(base);
    await openMenu("Filter");
    await tabTo(page.getByRole("link", { name: "To refine 1" }));
    await page.keyboard.press("Enter");
    await page.getByRole("link", { name: /^To refine 1 ?, remove filter$/ }).waitFor();
    await page.goto(`${base}/rules/${id}`);
    await tabTo(page.getByRole("button", { name: `Remove refinement mark: ${id}`, description: "Cannot be approved while marked for refinement" }));
    await page.keyboard.press("Enter");
    await expectOutcome(`${id} is not marked for refinement.`);
    await tabTo(page.getByRole("button", { name: `Approve ${id} v1` }));
    await page.keyboard.press("Enter");
    await expectOutcome(`${id} v1 is approved.`);
  });

  it("shows with the keyboard only the Rules an agent wrote without being asked, and then all again (RULARK-125 v1)", async () => {
    const own = await rules.createRule(db, { product: "SHOP", area: "Rules", sentence: "Gift cards expire." }, { by: "local user", via: "unasked" });
    const other = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Refunds take 5 days." });
    const listed = (id: string) => page.locator(".row").filter({ hasText: id });
    await page.goto(base);
    await openMenu("Filter");
    await expectNoViolations();
    await tabTo(page.getByRole("link", { name: "Agent wrote unasked 1" }));
    await page.keyboard.press("Enter");
    await listed(other.id).waitFor({ state: "detached" });
    await listed(own.id).waitFor();
    await expectNoViolations();
    await page.goto(`${base}/?written=agent`);
    await tabTo(page.getByRole("link", { name: /^Agent wrote unasked 1 ?, remove filter$/ }));
    await page.keyboard.press("Enter");
    await listed(other.id).waitFor();
  });

  it("narrows the list to an Area by its address, and shows the others again with the keyboard (RULARK-164 v1)", async () => {
    await registerProduct(db, { name: "Mail", prefix: "MAIL" });
    const card = await createRule(db, { product: "SHOP", area: "Gift cards", sentence: "Gift cards expire." });
    const refund = await createRule(db, { product: "SHOP", area: "Refunds", sentence: "Refunds take 5 days." });
    const mail = await createRule(db, { product: "MAIL", area: "Gift cards", sentence: "A gift card is sent by mail." });
    const listed = (id: string) => page.locator(".row").filter({ hasText: id });
    const address = `${base}/?product=SHOP&area=Gift+cards`;
    await page.goto(address);
    await listed(card.id).waitFor();
    expect(await listed(refund.id).count()).toBe(0);
    expect(await listed(mail.id).count()).toBe(0);
    await expectNoViolations();
    await tabTo(page.getByRole("link", { name: /^Area Gift cards ?✕? ?, remove filter$/ }));
    await page.keyboard.press("Enter");
    await listed(refund.id).waitFor();
    expect(await listed(mail.id).count()).toBe(0);
    // Another product leaves the Area behind.
    await page.goto(address);
    await openMenu("Product:");
    await tabTo(page.getByRole("link", { name: "Mail 1" }));
    await page.keyboard.press("Enter");
    await listed(mail.id).waitFor();
    expect(page.url()).toBe(`${base}/?product=MAIL`);
  });

  it("sets the priority of a Rule with the keyboard and moves focus to the announced outcome (RULARK-096 v1)", async () => {
    const { id } = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Gift cards expire." });
    await page.goto(`${base}/rules/${id}`);
    await tabTo(page.getByRole("button", { name: `High priority: ${id}` }));
    await page.keyboard.press("Enter");
    await expectOutcome(`${id} has High priority.`);
    expect(await page.getByRole("button", { name: `High priority: ${id}` }).getAttribute("aria-pressed")).toBe("true");
    await expectNoViolations();
  });

  it("connects a repository and disconnects it with the keyboard, and moves focus to each announced outcome", async () => {
    await page.goto(`${base}/products`);
    await tabTo(page.getByLabel("Connect a repository to Bookshop"));
    await page.keyboard.press("Enter");
    await tabTo(page.getByLabel("GitHub repository"));
    await page.keyboard.type("acme/shop");
    await tabTo(page.getByRole("button", { name: "Connect to Bookshop" }));
    await page.keyboard.press("Enter");
    await expectOutcome("acme/shop is connected to Bookshop.");
    await tabTo(page.getByLabel("Change repository of Bookshop"));
    await page.keyboard.press("Enter");
    await tabTo(page.getByRole("button", { name: "Disconnect acme/shop from Bookshop" }));
    await page.keyboard.press("Enter");
    await expectOutcome("Bookshop has no repository now.");
  });

  it("changes until when an approval can be withdrawn with the keyboard, and moves focus to the announced outcome", async () => {
    await page.goto(`${base}/settings/products/SHOP`);
    await tabTo(page.getByLabel("Change until when an approval of Bookshop can be withdrawn"));
    await page.keyboard.press("Enter");
    await expectNoViolations();
    await tabTo(page.getByRole("radio", { name: "Until it is Merged" }));
    await page.keyboard.press("ArrowDown");
    await tabTo(page.getByRole("button", { name: "Save" }));
    await page.keyboard.press("Enter");
    await expectOutcome("The approval of a version of Bookshop can be withdrawn at any time.");
  });

  it("restricts a product and opens it again with the keyboard, and moves focus to each announced outcome", async () => {
    await page.goto(`${base}/settings/products/SHOP`);
    await tabTo(page.getByLabel("Restrict Bookshop"));
    await page.keyboard.press("Enter");
    await expectNoViolations();
    await tabTo(page.getByRole("button", { name: "Restrict Bookshop" }));
    await page.keyboard.press("Enter");
    await expectOutcome("Bookshop is restricted");
    await tabTo(page.getByLabel("Remove restriction of Bookshop"));
    await page.keyboard.press("Enter");
    await tabTo(page.getByRole("button", { name: "Show Bookshop to everyone" }));
    await page.keyboard.press("Enter");
    await expectOutcome("Everyone in the whole space sees Bookshop.");
    await page.getByRole("link", { name: "Register a product" }).click();
    await page.getByRole("heading", { level: 1, name: "Register a product" }).waitFor();
    await tabTo(page.getByRole("textbox", { name: "Name" }));
    await page.keyboard.type("Toys");
    await tabTo(page.getByRole("textbox", { name: "Prefix" }));
    await page.keyboard.type("TOYS");
    await tabTo(page.getByRole("checkbox", { name: "Restricted" }));
    await page.keyboard.press("Space");
    await tabTo(page.getByRole("button", { name: "Register" }));
    await page.keyboard.press("Enter");
    await expectOutcome("Toys is saved, with the prefix TOYS.");
    await page.getByLabel("Remove restriction of Toys").waitFor();
  });

  it("archives the picked Rules, which stay picked while the person searches and reads", async () => {
    const ids: string[] = [];
    for (const sentence of ["Refunds are free.", "Gift cards expire.", "Totals include tax."]) ids.push((await createRule(db, { product: "SHOP", area: "Rules", sentence })).id);
    const pick = (id: string) => page.getByLabel(`Select ${id} to archive`);
    const reason = page.getByLabel(/^Why archive the/);
    const bar = (count: string) => page.getByRole("link", { name: `Archive ${count}` });
    await page.goto(base);
    expect(await reason.isVisible()).toBe(false);
    await pick(ids[0]!).check();
    await bar("1 selected Rule").click();
    expect(await reason.evaluate((el) => el === document.activeElement)).toBe(true);
    await reason.fill("We gave up");
    await expectNoViolations();
    await expectContrastInDark();

    await page.keyboard.press("Control+k");
    await page.keyboard.type("gift");
    await pick(ids[0]!).waitFor({ state: "detached" });
    await pick(ids[1]!).check();
    await page.locator("#index").getByRole("link", { name: ids[1]! }).click();
    await bar("2 selected Rules").waitFor();
    // Unpicked here, a Rule stays unpicked on the page the person goes back to.
    await page.goto(base);
    await pick(ids[2]!).check();
    await page.goto(`${base}/rules/${ids[0]}`);
    await pick(ids[2]!).uncheck();
    await page.goBack();
    await bar("2 selected Rules").waitFor();
    expect(await pick(ids[2]!).isChecked()).toBe(false);
    await page.getByRole("button", { name: "Archive selected" }).click();
    await expectOutcome("2 Rules are archived.");
    expect((await listRules(db, { product: "SHOP" })).map((r) => r.id)).toEqual([ids[2]]);

    await page.goto(base);
    expect(await reason.isVisible()).toBe(false);
    await pick(ids[2]!).check();
    await page.getByRole("link", { name: "Cancel" }).click();
    await expect.poll(() => pick(ids[2]!).isChecked()).toBe(false);

    // Someone takes one of the picked Rules, and the person opens another page before sending: Rulark still refuses.
    const other = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Coupons add up." });
    await approvePending(db, ids[2]!);
    await page.goto(base);
    await pick(ids[2]!).check();
    await pick(other.id).check();
    await reason.fill("We gave up");
    await takeDelta(db, ids[2]!, { version: 1, by: "ana" });
    await page.goto(`${base}/rules/${other.id}`);
    await page.getByRole("button", { name: "Archive selected" }).click();
    await expectOutcome("ana took the Delta");
    await bar("1 selected Rule").waitFor();
    await expectNoViolations();
    await page.getByRole("button", { name: "Archive selected" }).click();
    await expectOutcome("1 Rule is archived.");

    // With many Rules on a small screen, every row that gets the focus stays above the bar.
    for (let i = 0; i < 12; i++) await createRule(db, { product: "SHOP", area: "Rules", sentence: `Rule number ${i}.` });
    await page.setViewportSize({ width: 320, height: 568 });
    await page.goto(base);
    await page.locator(".pick input").first().check();
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => {
        const { left, right, top, bottom } = document.activeElement!.getBoundingClientRect();
        return document.activeElement!.contains(document.elementFromPoint((left + right) / 2, (top + bottom) / 2));
      })).toBe(true);
    }

    // On a small screen, Cancel after a search stays on the list.
    await page.getByRole("searchbox").fill("number 3");
    await page.locator(".row", { hasText: "Rule number 4." }).waitFor({ state: "detached" });
    await page.getByRole("link", { name: "Cancel" }).click();
    await page.waitForURL(`${base}/?q=number+3`);
    await page.locator(".pick input").first().check();
    expect(await page.locator("#found").textContent()).toBe("1 selected Rule to archive");
  });

  it("shows what waits above the list on a phone and beside it on a computer, with no axe violations (RULARK-214 v1)", async () => {
    await createRule(db, { product: "SHOP", area: "Rules", sentence: "Gift cards expire." });
    await expectAccessible("/");
    await expectContrastInDark();
    const top = async (selector: string) => (await page.locator(selector).boundingBox())!;
    expect((await top(".pane")).x).toBeGreaterThan((await top(".index")).x);
    await page.setViewportSize({ width: 375, height: 700 });
    await expectNoViolations();
    expect((await top(".pane")).y).toBeLessThan((await top(".index")).y);
    await tabTo(page.getByRole("link", { name: "Review 1 in Bookshop" }));
    await page.keyboard.press("Enter");
    await page.getByRole("button", { name: "Approve SHOP-001 v1" }).click();
    await expectOutcome("SHOP-001 v1 is approved.");
    await expectAccessible("/");
  });

  it("keeps the checkbox apart from the link and the markers of the open Rule, with 44px to press", async () => {
    const { id } = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Gift cards expire." });
    await page.goto(`${base}/rules/${id}`);
    const item = page.locator(".item");
    const box = (await page.getByLabel(`Select ${id} to archive`).boundingBox())!;
    const [around, press, link] = [(await item.boundingBox())!, (await item.locator(".pick").boundingBox())!, (await item.locator(".row").boundingBox())!];
    const focusRing = 4;
    const marker = 8;
    expect(box.x + box.width + focusRing).toBeLessThan(around.x + around.width - marker);
    expect(link.x + link.width + focusRing).toBeLessThan(box.x - focusRing);
    expect(press).toMatchObject({ width: 44, height: 44 });
    const name = (await item.locator(".id").boundingBox())!;
    expect(Math.abs(name.y + name.height / 2 - (box.y + box.height / 2))).toBeLessThanOrEqual(2);
    await page.mouse.click(press.x + press.width - 2, press.y + press.height / 2);
    expect(await page.getByLabel(`Select ${id} to archive`).isChecked()).toBe(true);
  });

  it("unpicks a Rule archived from its own page, and keeps the others picked", async () => {
    const { id } = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Points expire." });
    const other = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Points add up." });
    await page.goto(base);
    for (const picked of [id, other.id]) await page.getByLabel(`Select ${picked} to archive`).check();
    await page.goto(`${base}/rules/${id}`);
    await page.locator("summary", { hasText: "Archive" }).click();
    await page.locator(".action[open] textarea").fill("Not wanted.");
    await page.locator(".action[open]").getByRole("button", { name: "Archive" }).click();
    await expectOutcome(`${id} is archived.`);
    await page.getByRole("link", { name: "Archive 1 selected Rule" }).waitFor();
    expect(await page.getByLabel(`Select ${other.id} to archive`).isChecked()).toBe(true);
  });

  it("unpicks what a person lost the role to archive, and says so (RULARK-062 v3)", async () => {
    const mine = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Points expire." });
    const theirs = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Points add up." });
    await approvePending(db, theirs.id);
    await asAna(["writes", "approves"], async (origin) => {
      const bar = (count: string) => page.getByRole("link", { name: `Archive ${count}` });
      const unpicked = (text: string) => page.locator("#index").getByText(`No longer selected, because you do not have the role to archive ${text}`).waitFor();
      const pickBoth = async () => {
        await page.goto(origin);
        for (const { id } of [mine, theirs]) await page.getByLabel(`Select ${id} to archive`).check();
        await bar("2 selected Rules").waitFor();
      };
      // On a narrow screen the open Rule hides the list, and going back shows the page as it was left.
      await page.setViewportSize({ width: 320, height: 640 });
      await pickBoth();
      await db.execute(sql`delete from space_roles where role = 'approves'`);
      await page.goto(`${origin}/rules/${mine.id}`);
      await page.goBack();
      await unpicked(`it: ${theirs.id}`);
      await giveAna("approves");
      await page.setViewportSize({ width: 1280, height: 720 });
      await pickBoth();

      await db.execute(sql`delete from space_roles where role = 'approves'`);
      await page.reload();
      await unpicked(`it: ${theirs.id}`);
      expect(await page.locator("#found").textContent()).toContain(theirs.id);
      await bar("1 selected Rule").waitFor();
      await expectNoViolations();
      await expectContrastInDark();

      // Opening another Rule, which loads no page, says it too.
      await giveAna("approves");
      await pickBoth();
      await db.execute(sql`delete from space_roles where role = 'approves'`);
      await page.locator("#index a.row", { hasText: mine.id }).first().click();
      await unpicked(`it: ${theirs.id}`);
      await bar("1 selected Rule").waitFor();

      await db.execute(sql`delete from space_roles`);
      await page.getByRole("searchbox").fill("points");
      await unpicked(`it: ${mine.id}`);
      expect(await bar("").count()).toBe(0);
      // It stays while the person keeps typing.
      await page.getByRole("searchbox").fill("points expire");
      await page.locator(".row", { hasText: "Points add up." }).waitFor({ state: "detached" });
      await unpicked(`it: ${mine.id}`);
      await expectAccessible("/settings/products/SHOP", origin);
      await expectAccessible("/settings/members", origin);
      await page.getByText("Only a person with the Administers role changes roles and invites people.").waitFor();
    });
  });

  it("still sends a picked Rule that someone approved meanwhile, so none is archived (RULARK-062 v3, RULARK-078 v1)", async () => {
    const [mine, theirs] = [await createRule(db, { product: "SHOP", area: "Rules", sentence: "Points expire." }), await createRule(db, { product: "SHOP", area: "Rules", sentence: "Points add up." })];
    await asAna(["writes"], async (origin) => {
      await page.goto(origin);
      for (const { id } of [mine, theirs]) await page.getByLabel(`Select ${id} to archive`).check();
      await approvePending(db, theirs.id);
      await page.reload();
      await page.getByLabel(/^Why archive the/).fill("We gave up");
      await page.getByRole("button", { name: "Archive selected" }).click();
      await expectOutcome(theirs.id);
      expect((await listRules(db, { product: "SHOP" })).map((r) => r.id).sort()).toEqual([mine.id, theirs.id]);
    });
  });

  it("archives no picked Rule whose text changed, though the list loaded again since (RULARK-258 v1)", async () => {
    const [mine, theirs] = [await createRule(db, { product: "SHOP", area: "Rules", sentence: "Points expire." }), await createRule(db, { product: "SHOP", area: "Rules", sentence: "Points add up." })];
    await asAna(["writes"], async (origin) => {
      await page.goto(origin);
      for (const { id } of [mine, theirs]) await page.getByLabel(`Select ${id} to archive`).check();
      await changeRule(db, theirs.id, { examples: ["Given points, when a year passes, then they stay."] });
      await page.reload();
      await page.getByLabel(/^Why archive the/).fill("We gave up");
      await page.getByRole("button", { name: "Archive selected" }).click();
      await page.getByText(`Nothing was changed: ${theirs.id} changed after you opened this page.`).waitFor();
      expect((await listRules(db, { product: "SHOP" })).map((r) => r.id).sort()).toEqual([mine.id, theirs.id]);
      // Told once, the person can archive both.
      await page.getByRole("button", { name: "Archive selected" }).click();
      await expect.poll(() => listRules(db, { product: "SHOP" })).toEqual([]);
    });
  });

  it("asks and approves without the browser script (RULARK-162 v1)", async () => {
    const rule = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Gift cards expire." });
    page = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
    await page.goto(`${base}/rules/${rule.id}`);
    await page.locator("summary", { hasText: "Ask" }).click();
    await page.getByLabel("Your question").fill("When?");
    await page.getByRole("button", { name: `Ask: ${rule.id}` }).click();
    await page.getByText(`Your question is on ${rule.id}.`).waitFor();
    const approve = page.getByRole("button", { name: `Approve ${rule.id} v1 humans only`, exact: true });
    // Without scripts, Playwright's click does not notice that the double-click guard ended.
    await expect.poll(() => approve.evaluate((b) => getComputedStyle(b).pointerEvents)).toBe("auto");
    await approve.click();
    await page.getByText(`${rule.id} v1 is approved.`).waitFor();
  });

  it("keeps a typed text and its version until it is sent or cancelled", async () => {
    const rule = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Gift cards expire." });
    await approvePending(db, rule.id);
    await changeRule(db, rule.id, { changeReason: "Because.", sentence: "Gift cards never expire." });
    const path = `${base}/rules/${rule.id}`;
    const question = page.getByLabel("Your question");
    const ask = page.locator("summary", { hasText: "Ask" });
    const send = page.getByRole("button", { name: `Ask: ${rule.id}` });
    await page.goto(path);
    await ask.click();
    await page.getByLabel("About v1, in effect").check();
    await question.fill("When?");
    await page.reload();
    expect(await question.isVisible()).toBe(false);

    // The session ends: the form lands on a page without Rules, and the person comes back.
    await page.route("**/question", (route) => route.fulfill({ status: 303, headers: { location: "/nope" } }));
    await ask.click();
    await send.click();
    await page.waitForURL("**/nope");
    await page.unroute("**/question");
    await page.goto(path);
    expect(await question.inputValue()).toBe("When?");
    await send.click();
    await expectOutcome(`Your question is on ${rule.id}.`);
    expect((await getRule(db, rule.id)).approved!.questions).toMatchObject([{ reason: "When?" }]);

    await ask.click();
    expect(await question.inputValue()).toBe("");
    await question.fill("Why?");
    await page.getByRole("button", { name: "Cancel" }).click();
    expect(await ask.evaluate((el) => el === document.activeElement)).toBe(true);
    await page.reload();
    expect(await question.inputValue()).toBe("");
  });

  it("narrows the list while the person types, and keeps the open Rule", async () => {
    const open = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Gift cards expire." });
    await createRule(db, { product: "SHOP", area: "Rules", sentence: "Points never expire." });
    const refunds = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Refunds are free." });
    await page.goto(`${base}/rules/${open.id}`);
    await page.keyboard.press("Control+k");
    await page.keyboard.type("refund");
    await page.getByText("1 Rule found").waitFor({ state: "attached" });
    expect(await page.locator(".row").allInnerTexts()).toEqual([expect.stringContaining("Refunds are free.")]);
    expect(await page.getByRole("heading", { level: 1 }).innerText()).toBe("Gift cards expire.");
    expect(new URL(page.url()).search).toBe("?q=refund");
    // Its position is in the narrowed list too, which does not hold it.
    expect(await page.locator(".position").innerText()).toBe("");
    // The next Rule comes from the narrowed list, which stays narrowed.
    expect(await page.getByRole("link", { name: `Next Rule: ${refunds.id}` }).getAttribute("href")).toBe(`/rules/${refunds.id}?q=refund`);
    await page.getByRole("button", { name: `Approve ${open.id} v1` }).click();
    await expectOutcome(`${open.id} v1 is approved.`);
    expect(await page.getByRole("heading", { level: 1 }).innerText()).toBe("Refunds are free.");
    expect(new URL(page.url()).search).toBe("?q=refund");
  });

  it("narrows the list again after a search that found nothing, and keeps the focus in it", async () => {
    for (const sentence of ["Gift cards expire.", "Gifts are wrapped."]) await createRule(db, { product: "SHOP", area: "Rules", sentence });
    await page.goto(`${base}/?q=nothing`);
    const search = page.getByRole("searchbox");
    await search.fill("gift");
    await page.getByText("2 Rules found").waitFor({ state: "attached" });
    expect(await search.evaluate((el) => el === document.activeElement)).toBe(true);
  });

  it("keeps the focus of the person who moves on to Next Rule before the search answers", async () => {
    const create = (sentence: string) => createRule(db, { product: "SHOP", area: "Rules", sentence });
    const open = await create("Gift cards expire.");
    await create("Points never expire.");
    const refunds = await create("Refunds are free.");
    await page.goto(`${base}/rules/${open.id}`);
    const search = page.getByRole("searchbox");
    const next = page.getByRole("link", { name: /^Next Rule/ });
    const searchThenTabToNext = async (text: string, found: string) => {
      let answer!: () => void;
      const held = new Promise<void>((resolve) => { answer = resolve; });
      await page.route("**/rules/*?q=*", async (route) => { await held; await route.continue(); });
      await search.fill(text);
      await tabTo(next);
      answer();
      await page.getByText(found).waitFor({ state: "attached" });
      await page.unroute("**/rules/*?q=*");
    };
    await searchThenTabToNext("refund", "1 Rule found");
    expect(await next.evaluate((el) => el === document.activeElement)).toBe(true);
    expect(await next.getAttribute("aria-label")).toBe(`Next Rule: ${refunds.id}`);

    await searchThenTabToNext("nothing", "0 Rules found");
    expect(await next.count()).toBe(0);
    expect(await search.evaluate((el) => el === document.activeElement)).toBe(true);
  });

  it("keeps the product filter while the person searches", async () => {
    await registerProduct(db, { name: "Mail", prefix: "MAIL" });
    for (const product of ["SHOP", "MAIL"]) for (const sentence of ["Refunds are free.", "Gifts expire."]) await createRule(db, { product, area: "Rules", sentence });
    await page.goto(base);
    await page.locator(".picker summary", { hasText: "Product:" }).click();
    await page.getByRole("link", { name: "Mail 2" }).click();
    await page.getByRole("searchbox").fill("refund");
    // A screen reader hears of the matches elsewhere too.
    await page.getByText("1 Rule found. 1 found in other products").waitFor({ state: "attached" });
    expect(await page.locator(".row .id").allInnerTexts()).toEqual(["MAIL-001"]);
    await page.locator(".picker summary", { hasText: "Product:" }).click();
    await page.getByRole("link", { name: /^All products/ }).click();
    await page.waitForURL(`${base}/?q=refund&all=SHOP`);
    expect(await page.locator(".row .id").allInnerTexts()).toEqual(["SHOP-001", "MAIL-001"]);
  });

  it("shows a pending change in the way the person chooses, with no axe violations (RULARK-250 v1)", { timeout: 30_000 }, async () => {
    const rules = [];
    for (const what of ["Refunds", "Returns"]) {
      const { id } = await createRule(db, { product: "SHOP", area: "Rules", sentence: `${what} take five days.` });
      await approvePending(db, id, "Beto");
      await changeRule(db, id, { changeReason: "Because.", sentence: `${what} take two days.` });
      rules.push(id);
    }
    const read = () => page.locator(".change").innerText();
    await page.goto(`${base}/rules/${rules[0]}`);
    expect(await read()).not.toContain("in effect");
    // The radios are one group for the keyboard: Tab reaches it and the arrows choose.
    await tabTo(page.getByRole("radio", { name: "Differences" }));
    await page.keyboard.press("ArrowRight");
    expect(await read()).toMatch(/v1, in effect\s+Refunds take five days\.\s+v2, waits for approval\s+Refunds take two days\./);
    await expectNoViolations();
    await page.keyboard.press("ArrowRight");
    await page.goto(`${base}/rules/${rules[1]}`);
    await page.getByRole("radio", { name: "New only" }).check();
    expect(await read()).toContain("Returns take two days.");
    expect(await read()).not.toContain("five");
    await expectNoViolations();
    await expectContrastInDark();
    await page.setViewportSize({ width: 320, height: 640 });
    const tops = await page.locator(".views label").evaluateAll((labels) => labels.map((l) => l.getBoundingClientRect().top));
    expect(new Set(tops).size, "the three choices stay on one line on a small phone").toBe(1);
  });

  it("keeps on the account what a person chooses on the preferences page (RULARK-252 v1, RULARK-253 v1, RULARK-254 v1, RULARK-255 v1, RULARK-272 v1)", { timeout: 40_000 }, async () => {
    const rules: string[] = [];
    for (const what of ["Refunds", "Returns", "Gifts"]) {
      const { id } = await createRule(db, { product: "SHOP", area: "Rules", sentence: `${what} take five days.` });
      await approvePending(db, id, "Beto");
      await changeRule(db, id, { changeReason: "Because.", sentence: `${what} take two days.` });
      rules.push(id);
    }
    await asAna(["writes", "approves"], async (origin) => {
      const shown = () => page.locator(".views input:checked").getAttribute("value");
      const open = async (id: string) => {
        await page.goto(`${origin}/rules/${id}`);
        return shown();
      };
      const theme = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
      // A closed list takes the letters of the option typed, which all start differently.
      const save = async (choices: Record<string, string>) => {
        await page.goto(`${origin}/preferences`);
        for (const [label, option] of Object.entries(choices)) {
          await tabTo(page.getByLabel(label));
          await page.keyboard.type(option);
        }
        await tabTo(page.getByRole("button", { name: "Save" }));
        await page.keyboard.press("Enter");
        await page.getByRole("status").filter({ hasText: "saved" }).waitFor();
      };
      expect(await open(rules[0]!)).toBe("diff");
      const light = await theme();
      const approved = await page.locator("time").first().innerText();
      await tabTo(page.locator(".views input:checked"));
      for (let i = 0; i < 2; i++) await Promise.all([page.waitForResponse("**/preferences/last-change-view"), page.keyboard.press("ArrowRight")]);
      // Another device of the same person, in another language, has nothing of this browser.
      page = await (await browser.newContext({ locale: "pt-BR" })).newPage();
      expect(await open(rules[1]!)).toBe("new");
      expect(await page.locator("time").first().innerText()).toBe(approved);
      await save({ Theme: "Dark", "Pending changes open as": "Before and after", "After approving a Rule": "Stay", "Dates and times": "As" });
      await expectNoViolations();
      expect(await theme()).not.toBe(light);
      expect(await open(rules[1]!)).toBe("both");
      expect(await theme()).not.toBe(light);
      expect(await page.locator("time").first().innerText()).toContain("de ");
      await tabTo(page.getByRole("button", { name: /^Approve / }));
      await page.keyboard.press("Enter");
      await expectOutcome("approved");
      expect(new URL(page.url()).pathname).toBe(`/rules/${rules[1]}`);
      // A page that is not the person's own keeps the theme.
      await page.goto(`${origin}/rules/NOPE-1`);
      expect(await theme()).not.toBe(light);
    });
  });

  describe("citations", () => {
    for (const [container, choice, width] of [["below the line", "below", 1280], ["below the line", "below", 390], ["in a panel", "panel", 390], ["in a panel", "panel", 1280]] as const) {
      it(`opens a cited Rule ${container} and closes it with the keyboard, at ${width}px (RULARK-289 v1, RULARK-290 v1, RULARK-291 v1, RULARK-292 v1, RULARK-293 v1)`, { timeout: 40_000 }, async () => {
        const add = async (sentence: string) => {
          const { id } = await createRule(db, { product: "SHOP", area: "Rules", sentence });
          await approvePending(db, id, "Beto");
          return id;
        };
        const c = await add("A refund goes to the card that paid.");
        const b = await add(`A return is refunded as [the refund rule](${c}) says.`);
        const d = await add("A gift card never expires.");
        const a = await add(`When a customer sends back an order that was delivered, the shop takes it as [a return](${b}) and keeps [gift cards](${d}) as they are, whatever the reason the customer gives.`);
        await asAna(["writes", "approves"], async (origin) => {
          await page.setViewportSize({ width, height: 844 });
          await page.goto(`${origin}/preferences`);
          await tabTo(page.getByLabel("A cited Rule opens"));
          if (choice === "panel") await page.keyboard.type("In");
          await tabTo(page.getByRole("button", { name: "Save" }));
          await page.keyboard.press("Enter");
          await expectOutcome("saved");
          await page.goto(`${origin}/rules/${a}`);
          const citation = page.getByRole("heading", { level: 1 }).getByRole("link", { name: "a return" });
          const cited = (id: string) => page.getByRole("dialog", { name: `Cited Rule ${id}` });
          const focused = (on: Locator) => expect.poll(() => on.evaluate((el) => el === document.activeElement)).toBe(true);
          const preview = page.getByRole("region", { name: `Preview of ${b}` });

          await tabTo(citation);
          await preview.waitFor();
          // A scroll that arrives after the focus leaves the preview of the focused citation.
          await citation.dispatchEvent("scroll");
          expect(await preview.count()).toBe(1);
          await expectNoViolations();
          await page.keyboard.press("Escape");
          await preview.waitFor({ state: "detached" });
          const top = () => citation.evaluate((el) => Math.round(el.getBoundingClientRect().top));
          const before = await top();
          await page.keyboard.press("Enter");
          await focused(cited(b));
          expect(await cited(b).innerText()).toContain("A return is refunded");
          expect(await citation.getAttribute("aria-expanded")).toBe("true");
          await expectNoViolations();
          await expectContrastInDark();
          const box = (await cited(b).boundingBox())!;
          const line = (await citation.boundingBox())!;
          if (choice === "below") expect(box.y).toBeGreaterThanOrEqual(line.y + line.height - 2);
          else if (width === 390) expect([box.x, box.width, Math.round(box.y + box.height)]).toEqual([0, 390, 844]);
          else {
            expect(box.x + box.width).toBe(width);
            // Where there is no room beside the list, it opens at the bottom and leaves the sentence its width.
            await page.setViewportSize({ width: 1024, height: 844 });
            const sheet = (await cited(b).boundingBox())!;
            expect([sheet.x, sheet.width, Math.round(sheet.y + sheet.height)]).toEqual([0, 1024, 844]);
            await page.setViewportSize({ width, height: 844 });
          }

          await tabTo(cited(b).getByRole("link", { name: "the refund rule" }));
          // A card below the line moves to the new line breaks, and keeps the focus inside it.
          await page.setViewportSize({ width: width - 20, height: 844 });
          await page.evaluate(() => new Promise(requestAnimationFrame));
          await focused(cited(b).getByRole("link", { name: "the refund rule" }));
          await page.setViewportSize({ width, height: 844 });
          await page.keyboard.press("Enter");
          await focused(cited(c));
          await tabTo(cited(c).getByRole("button", { name: `Back to ${b}` }));
          await page.keyboard.press("Enter");
          await focused(cited(b));
          await tabTo(cited(b).getByRole("link", { name: "the refund rule" }));
          await page.keyboard.press("Enter");
          await focused(cited(c));
          // The browser's back returns to the one before, then closes.
          await page.goBack();
          await focused(cited(b));
          await page.goBack();
          await focused(citation);
          expect(await page.getByRole("dialog").count()).toBe(0);
          expect([await top(), new URL(page.url()).pathname, await preview.count()]).toEqual([before, `/rules/${a}`, 0]);

          await page.keyboard.press("Enter");
          await focused(cited(b));
          await tabTo(cited(b).getByRole("button", { name: `Close ${b}` }));
          await page.keyboard.press("Enter");
          await focused(citation);
          await page.keyboard.press("Enter");
          await focused(cited(b));
          await page.keyboard.press("Escape");
          await focused(citation);
          expect(await page.getByRole("dialog").count()).toBe(0);
          // Another citation takes the place of the open one.
          await page.keyboard.press("Enter");
          await focused(cited(b));
          const other = page.getByRole("heading", { level: 1 }).getByRole("link", { name: "gift cards" });
          await other.focus();
          await page.keyboard.press("Enter");
          await focused(cited(d));
          expect(await page.getByRole("dialog").count()).toBe(1);
          await page.keyboard.press("Escape");
          await focused(other);
        });
      });
    }

    it("opens the Rule pressed in the preview of another citation, over a card two deep (RULARK-293 v1)", { timeout: 40_000 }, async () => {
      const add = async (sentence: string) => {
        const { id } = await createRule(db, { product: "SHOP", area: "Rules", sentence });
        await approvePending(db, id, "Beto");
        return id;
      };
      const c = await add("A refund goes to the card that paid.");
      const b = await add(`A return is refunded as [the refund rule](${c}) says.`);
      const e = await add("A voucher is valid for a year.");
      const d = await add(`A gift card follows [the voucher rule](${e}).`);
      const a = await add(`An order comes back as [a return](${b}), and keeps [gift cards](${d}).`);
      await page.setViewportSize({ width: 1280, height: 844 });
      await page.goto(`${base}/rules/${a}`);
      const cited = (id: string) => page.getByRole("dialog", { name: `Cited Rule ${id}` });
      const sentence = page.getByRole("heading", { level: 1 });
      await sentence.getByRole("link", { name: "a return" }).click();
      await cited(b).getByRole("link", { name: "the refund rule" }).click();
      await cited(c).waitFor();
      await sentence.getByRole("link", { name: "gift cards" }).hover();
      await page.getByRole("region", { name: `Preview of ${d}` }).getByRole("link", { name: "the voucher rule" }).click();
      await cited(e).waitFor();
      // Back goes to the Rule of the citation, then closes.
      await page.goBack();
      await cited(d).waitFor();
      await page.goBack();
      await expect.poll(() => page.getByRole("dialog").count()).toBe(0);
      expect(new URL(page.url()).pathname).toBe(`/rules/${a}`);
    });

    it("opens and closes a cited Rule on a Rule opened without a full load (RULARK-292 v1, RULARK-294 v1)", { timeout: 40_000 }, async () => {
      const add = async (sentence: string) => {
        const { id } = await createRule(db, { product: "SHOP", area: "Rules", sentence });
        await approvePending(db, id, "Beto");
        return id;
      };
      const b = await add("A refund goes to the card that paid.");
      const a = await add(`A return is refunded as [the refund rule](${b}) says.`);
      const d = await add(`An exchange follows [the refund rule](${b}).`);
      await page.setViewportSize({ width: 1280, height: 844 });
      await page.goto(`${base}/rules/${a}`);
      await page.evaluate(() => Object.assign(window, { loadedOnce: true }));
      const dialog = page.getByRole("dialog", { name: `Cited Rule ${b}` });
      const citation = page.getByRole("heading", { level: 1 }).getByRole("link", { name: "the refund rule" });
      const shows = async (id: string) => {
        await expect.poll(() => page.locator("#rule").getAttribute("data-rule")).toBe(id);
        expect([new URL(page.url()).pathname, await page.getByRole("dialog").count()]).toEqual([`/rules/${id}`, 0]);
      };
      await citation.click();
      await dialog.waitFor();
      await page.goBack();
      await shows(a);

      await page.locator(`#index a.row[href^="/rules/${d}"]`).first().click();
      await shows(d);
      await citation.click();
      await dialog.waitFor();
      await page.goBack();
      await shows(d);

      // Another Rule opened over an open cited Rule closes it, and Back returns to the Rule as it was.
      await citation.click();
      await dialog.waitFor();
      await page.locator(`#index a.row[href^="/rules/${a}"]`).first().click();
      await shows(a);
      await page.goBack();
      await shows(d);
      expect(await page.evaluate(() => "loadedOnce" in window)).toBe(true);
    });

    it("leaves no history entry that changes nothing after a Rule or a search under an open cited Rule (RULARK-292 v1, RULARK-293 v1)", { timeout: 40_000 }, async () => {
      const add = async (sentence: string) => {
        const { id } = await createRule(db, { product: "SHOP", area: "Rules", sentence });
        await approvePending(db, id, "Beto");
        return id;
      };
      const c = await add("A refund goes to the card that paid.");
      const b = await add(`A return is refunded as [the refund rule](${c}) says.`);
      const a = await add(`An order comes back as [a return](${b}).`);
      const d = await add("A gift card never expires.");
      await page.setViewportSize({ width: 1280, height: 844 });
      const cited = (id: string) => page.getByRole("dialog", { name: `Cited Rule ${id}` });
      const citation = page.getByRole("heading", { level: 1 }).getByRole("link", { name: "a return" });
      const row = (id: string) => page.locator(`#index a.row[href^="/rules/${id}"]`).first();
      const shows = async (path: string, dialogs = 0) => {
        await expect.poll(async () => [new URL(page.url()).pathname, await page.locator("#rule").getAttribute("data-rule"), await page.getByRole("dialog").count()]).toEqual([path, path.split("/")[2] ?? null, dialogs]);
      };
      const start = async () => {
        await page.goto(`${base}/preferences`);
        await page.goto(`${base}/rules/${a}`);
        await citation.click();
        await cited(b).getByRole("link", { name: "the refund rule" }).click();
        await cited(c).waitFor();
      };
      const leaves = async () => {
        await page.goBack();
        await expect.poll(() => new URL(page.url()).pathname).toBe("/preferences");
      };

      // A page loaded again over a cited Rule shows none, and keeps the search.
      await page.goto(`${base}/preferences`);
      await page.goto(`${base}/rules/${a}`);
      await citation.click();
      await cited(b).waitFor();
      await page.getByRole("searchbox").fill("gift");
      await page.getByText("1 Rule found").waitFor({ state: "attached" });
      await page.reload();
      await shows(`/rules/${a}`);
      await expect.poll(() => new URL(page.url()).search).toBe("?q=gift");
      await leaves();

      // Another Rule over two cited Rules: one Back for the Rule, the next leaves it.
      await start();
      await row(d).click();
      await shows(`/rules/${d}`);
      await page.goBack();
      await shows(`/rules/${a}`);
      await leaves();

      // The open Rule's own row closes what is cited, and leaves nothing behind.
      await start();
      await row(a).click();
      await shows(`/rules/${a}`);
      await leaves();

      // A search made over cited Rules stays as Back closes them, one at a time.
      await start();
      await page.getByRole("searchbox").fill("gift");
      await page.getByText("1 Rule found").waitFor({ state: "attached" });
      const searched = async () => {
        expect([new URL(page.url()).search, await page.getByRole("searchbox").inputValue(), await page.locator("#index .row").count()]).toEqual(["?q=gift", "gift", 1]);
      };
      await page.goBack();
      await cited(b).waitFor();
      await shows(`/rules/${a}`, 1);
      await searched();
      await page.goBack();
      await shows(`/rules/${a}`);
      await searched();
      await leaves();

      // And it stays when another Rule is opened from under the cited one.
      await start();
      await page.getByRole("searchbox").fill("gift");
      await page.getByText("1 Rule found").waitFor({ state: "attached" });
      await row(d).click();
      await shows(`/rules/${d}`);
      await page.goBack();
      await shows(`/rules/${a}`);
      await searched();
      await leaves();
    });

    it("says on the approval screen what waits and what takes effect (RULARK-284 v1)", async () => {
      const add = async (sentence: string) => (await createRule(db, { product: "SHOP", area: "Rules", sentence })).id;
      const cited = await add("A refund goes to the card that paid.");
      const citer = await add(`A return is refunded as [the refund rule](${cited}) says.`);
      await approvePending(db, citer, "Beto");
      const next = await add(`An exchange follows [a return](${citer}).`);
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await page.goto(`${base}/rules/${cited}`);
        await page.getByText("Approving puts it into effect.").waitFor();
        await expectNoViolations();
        await expectContrastInDark();
      }
      await page.goto(`${base}/rules/${next}`);
      await page.getByRole("heading", { name: "Rules this version would wait for" }).waitFor();
      await expectNoViolations();
      await page.goto(`${base}/rules/${citer}`);
      await page.getByText("v1 approved, waiting for").waitFor();
      await expectNoViolations();
      await tabTo(page.getByRole("link", { name: cited, exact: true }).first());
      await page.keyboard.press("Enter");
      await page.waitForURL(new RegExp(`/rules/${cited}`));
    });

    it("links a citation to the cited Rule without the script", async () => {
      const { id: cited } = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Refunds take five days." });
      const { id } = await createRule(db, { product: "SHOP", area: "Rules", sentence: `Returns follow [the refunds](${cited}).` });
      page = await (await browser.newContext({ javaScriptEnabled: false })).newPage();
      await page.goto(`${base}/rules/${id}`);
      await tabTo(page.getByRole("link", { name: "the refunds", exact: true }));
      await page.keyboard.press("Enter");
      await page.waitForURL(`${base}/rules/${cited}`);
    });
  });

  it("shows the list, then the open Rule in its place, on a narrow screen", async () => {
    const rule = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Gift cards expire." });
    await page.setViewportSize({ width: 375, height: 740 });
    await page.goto(base);
    // The long hint does not fit beside the header on a phone.
    const hint = () => page.getByRole("searchbox", { name: "Find by id, text or Area" }).getAttribute("placeholder");
    await expect.poll(hint).toBe("Find");
    await page.setViewportSize({ width: 1280, height: 740 });
    await expect.poll(hint).toBe("Find by id, text or Area");
    await page.setViewportSize({ width: 375, height: 740 });
    // A page without the Rule list has the same box.
    await page.goto(`${base}/settings`);
    await expect.poll(hint).toBe("Find");
    await page.goto(base);
    const approve = page.getByRole("button", { name: `Approve ${rule.id} v1` });
    expect(await approve.isVisible()).toBe(false);
    await page.locator(".row").click();
    await approve.waitFor();
    expect(await page.locator(".row").isVisible()).toBe(false);
    await page.getByRole("link", { name: "All Rules", exact: true }).click();
    await page.locator(".row").waitFor();
  });

  it("keeps the search and the filter menus on screen however far the list scrolls (RULARK-174 v1)", async () => {
    let last = "";
    for (let i = 1; i <= 30; i++) last = (await createRule(db, { product: "SHOP", area: "Rules", sentence: `Refunds take ${i} days.` })).id;
    for (const width of [1280, 375]) {
      await page.setViewportSize({ width, height: 700 });
      await page.goto(base);
      await page.locator(".row").filter({ hasText: last }).scrollIntoViewIfNeeded();
      for (const control of [page.getByRole("searchbox"), page.locator(".picker summary", { hasText: "Filter" })]) {
        const box = (await control.boundingBox())!;
        expect({ width, onScreen: box.y >= 0 && box.y + box.height <= 700 }).toEqual({ width, onScreen: true });
      }
      await expectNoViolations();
    }
  });

  it("keeps the product menu one line high after a product is picked (RULARK-175 v1)", async () => {
    await registerProduct(db, { name: "Rulark", prefix: "RULARK" });
    await createRule(db, { product: "SHOP", area: "Rules", sentence: "Gift cards expire." });
    await createRule(db, { product: "RULARK", area: "Rules", sentence: "Refunds are free." });
    await page.goto(base);
    const menu = page.locator(".picker summary", { hasText: "Product:" });
    const height = (await menu.boundingBox())!.height;
    await page.goto(`${base}/?product=RULARK`);
    expect((await menu.boundingBox())!.height).toBe(height);
  });

  it("keeps every filter and its X in sight when they do not fit in one line (RULARK-176 v1)", async () => {
    await registerProduct(db, { name: "A product with a rather long name", prefix: "LONG" });
    await createRule(db, { product: "SHOP", area: "Rules", sentence: "Gift cards expire." });
    await createRule(db, { product: "LONG", area: "Gift cards and refunds by email", sentence: "Refunds are free." });
    for (const [width, height] of [[1280, 800], [320, 640], [667, 375]] as const) {
      await page.setViewportSize({ width, height });
      await page.goto(`${base}/?product=LONG&area=Gift+cards+and+refunds+by+email&questions=open&written=agent&refinement=marked`);
      const chips = page.locator(".filterbar .chip");
      expect(await chips.count()).toBe(6);
      // Each one is what a click at its end, where the X or the arrow is, would reach.
      const reached = await chips.evaluateAll((all) => all.map((chip) => {
        const box = chip.getBoundingClientRect();
        return box.right <= innerWidth && chip.contains(document.elementFromPoint(box.right - 12, box.top + box.height / 2));
      }));
      expect({ width, reached }).toEqual({ width, reached: Array(6).fill(true) });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await page.locator(".picker summary", { hasText: "Filter" }).click();
      const list = (await page.locator(".picker[open] > ul").boundingBox())!;
      const button = (await page.locator(".picker[open] > summary").boundingBox())!;
      expect(list.y).toBeGreaterThanOrEqual(button.y + button.height);
      await expectNoViolations();
    }
  });

  it("closes a filter menu when the keyboard leaves it", async () => {
    await createRule(db, { product: "SHOP", area: "Rules", sentence: "Gift cards expire." });
    await page.goto(base);
    const open = page.locator(".picker[open]");
    await openMenu("Filter");
    await page.keyboard.press("Escape");
    expect(await open.count()).toBe(0);
    await page.keyboard.press("Enter");
    for (let i = 0; i < 4; i++) await page.keyboard.press("Tab");
    expect(await open.count()).toBe(0);
  });

  it("returns with All Rules to the Rule far down the list, clear of what stays in view, on a narrow screen (RULARK-168 v1)", async () => {
    const made: string[] = [];
    for (let i = 1; i <= 14; i++) made.push((await createRule(db, { product: "SHOP", area: "Rules", sentence: `Refunds take ${i} days.` })).id);
    const [far, after] = made.slice(-2) as [string, string];
    await page.setViewportSize({ width: 375, height: 600 });
    await page.goto(`${base}/rules/${far}`);
    // The next one, so the return is to the Rule that is open and not to the one picked in the list.
    await page.getByRole("link", { name: `Next Rule: ${after}` }).click();
    await tabTo(page.getByRole("link", { name: "All Rules", exact: true }));
    await page.keyboard.press("Enter");
    const row = page.locator(`#at-${after} .row`);
    // What is on top at the row's first line is the row itself, not the search, the filters or a heading.
    await expect.poll(() => row.evaluate((el) => {
      const { left, top } = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(left + 20, top + 6));
    })).toBe(true);
    expect(await page.locator(`#at-${after}`).evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe("none");
    await expectNoViolations();
  });

  it("skips from the top of the list page to the Rule beside it, with the keyboard (RULARK-170 v1)", async () => {
    await createRule(db, { product: "SHOP", area: "Rules", sentence: "Gift cards expire." });
    await page.goto(`${base}/?q=cards`);
    const skip = page.getByRole("link", { name: "Skip to the Rule" });
    await page.keyboard.press("Tab");
    expect(await skip.evaluate((el) => el === document.activeElement)).toBe(true);
    expect(await skip.evaluate((el) => getComputedStyle(el).outlineStyle)).not.toBe("none");
    await page.keyboard.press("Enter");
    expect(await page.locator("#rule").evaluate((el) => el === document.activeElement)).toBe(true);
    await page.setViewportSize({ width: 375, height: 640 });
    await page.goto(`${base}/?q=cards`);
    expect(await skip.isVisible()).toBe(false);
  });

  it("goes to the next Rule with the keyboard, without deciding any", async () => {
    const create = (sentence: string) => createRule(db, { product: "SHOP", area: "Rules", sentence });
    const aside = await create("Gift cards expire.");
    const next = await create("Refunds are free.");
    await moveRule(db, aside.id, "put_in_icebox", { by: "Beto", reason: "Not now." });
    await page.goto(`${base}/rules/${aside.id}`);
    await tabTo(page.getByRole("link", { name: `Next Rule: ${next.id}` }));
    await page.keyboard.press("Enter");
    await page.getByRole("heading", { level: 1, name: "Refunds are free." }).waitFor();
    expect(await page.getByRole("link", { name: /^Next Rule/ }).count()).toBe(0);
    expect((await listRules(db, { product: "SHOP" })).map((r) => r.status)).toEqual(["pending"]);
  });

  it("does not approve the Rule that opens when the person clicks Next Rule twice", async () => {
    const create = (sentence: string) => createRule(db, { product: "SHOP", area: "Rules", sentence });
    const first = await create("Gift cards expire.");
    const second = await create("Refunds are free.");
    await askQuestion(db, second.id, { version: 1, by: "Beto", reason: "Always?" });
    const bar = async (id: string, control: Locator) => {
      await page.goto(`${base}/rules/${id}`);
      return (await control.boundingBox())!;
    };
    for (const width of [1280, 900, 320]) {
      await page.setViewportSize({ width, height: 720 });
      const next = await bar(first.id, page.getByRole("link", { name: /^Next Rule/ }));
      const approve = await bar(second.id, page.getByRole("button", { name: `Approve ${second.id} v1` }));
      const samePlace = next.x < approve.x + approve.width && approve.x < next.x + next.width && next.y < approve.y + approve.height && approve.y < next.y + next.height;
      expect(samePlace, `at ${width}px`).toBe(false);
    }
  });

  it("says where the opened Rule stands among the ones waiting (RULARK-159 v1)", async () => {
    const create = (sentence: string) => createRule(db, { product: "SHOP", area: "Rules", sentence });
    const first = await create("Gift cards expire.");
    const second = await create("Refunds are free.");
    await page.goto(`${base}/rules/${first.id}`);
    const region = page.getByRole("region", { name: second.id });
    await page.getByRole("region", { name: first.id }).focus();
    await tabTo(page.getByRole("link", { name: `Next Rule: ${second.id}` }));
    await page.keyboard.press("Enter");
    await region.getByText("2 of 2 waiting").waitFor();

    await tabTo(page.getByRole("button", { name: `Approve ${second.id} v1` }));
    await page.keyboard.press("Enter");
    await expectOutcome(`${second.id} v1 is approved.`);
    await page.getByRole("region", { name: first.id }).getByText("1 of 1 waiting").waitFor();
  });

  it("slides in another Rule without holding clicks, and not for someone who asked for less motion (RULARK-161 v1)", async () => {
    const create = (sentence: string) => createRule(db, { product: "SHOP", area: "Rules", sentence });
    const [first, second, third] = [await create("Gift cards expire."), await create("Refunds are free."), await create("Points never expire.")];
    const moving = () => page.evaluate(() => document.getAnimations().some((a) => (a as CSSAnimation).animationName === "enter"));
    const next = (to: string) => page.getByRole("link", { name: `Next Rule: ${to}` });
    await page.goto(`${base}/rules/${first.id}`);
    expect(await moving()).toBe(false);
    await next(second.id).click();
    await page.waitForURL(`${base}/rules/${second.id}`);
    // Held at its first moment, the click still reaches the link.
    expect(await page.evaluate(() => document.getAnimations().map((a) => (a.pause(), (a.currentTime = 0), (a as CSSAnimation).animationName)))).toContain("enter");
    await next(third.id).click();
    await page.waitForURL(`${base}/rules/${third.id}`);
    // The same Rule, shown again, stays in place.
    await page.reload();
    expect(await moving()).toBe(false);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await next(first.id).click();
    await page.waitForURL(`${base}/rules/${first.id}`);
    expect(await moving()).toBe(false);
  });

  it("approves with the keyboard and moves focus to the announced outcome", async () => {
    const rule = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Only a person approves a Rule." });
    await page.goto(`${base}/rules/${rule.id}`);

    await tabTo(page.getByRole("button", { name: `Approve ${rule.id} v1` }));
    await page.keyboard.press("Enter");
    await expectOutcome(`${rule.id} v1 is approved.`);
  });
});
