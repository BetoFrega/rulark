import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import type pg from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setSpaceBlocked } from "../src/core/blocks";
import { acceptInvite, InvalidInvite, makeInvite } from "../src/core/invites";
import { type Role, roles } from "../src/core/roles";
import { createRule } from "./core";
import type { Person } from "../src/core/reach";
import { reachOf } from "../src/core/spaces";
import type { MemberLimit } from "../src/core/limits";
import type { SpaceDb } from "../src/core/texts";
import { createDb } from "../src/db/client";
import { spaceInvites, spaceMembers, spaceRoles, spaces, users } from "../src/db/schema";
import type { Log } from "../src/log";
import { type Email, inviteEmail, type SendEmail } from "../src/web/invite-email";
import { createWebApp, INVITE_COOKIE, LOCAL_PERSON, type WebEnv } from "../src/web/routes";
import { approvePending, connectInFirstSpace, newSpace, withTestDb } from "./db";
import { connectMcp, failOnLog } from "./mcp-client";

const origin = "http://rulark.test";

// A block of its own: in the Workers runtime every test file shares one top level, and so its hooks.
describe("invites", () => {
  let db: SpaceDb;
  let close: () => Promise<void>;
  let sent: Email[];
  let sendEmail: SendEmail | undefined;
  let log: Log;
  // What Rulark Cloud passes in; a team that hosts Rulark passes none.
  let memberLimit: MemberLimit | undefined;
  // Ana administers Acme, the first space. Bruno and Carla signed in and are in no space.
  const ana: Person = { login: "ana-dev", userId: "ana" };
  const bruno: Person = { login: "Bruno", userId: "bruno" };
  const carla: Person = { login: "Carla", userId: "carla" };

  beforeEach(async () => {
    ({ db, close } = await withTestDb());
    await db.update(spaces).set({ name: "Acme" });
    for (const { login, userId } of [ana, bruno, carla]) await db.insert(users).values({ id: userId!, name: login, email: `${userId}@example.com`, githubLogin: login });
    await db.insert(spaceMembers).values({ spaceId: 1, userId: "ana" });
    await db.insert(spaceRoles).values(roles.map((role) => ({ spaceId: 1, userId: "ana", role, givenBy: "ana-dev" })));
    sent = [];
    sendEmail = async (email) => void sent.push(email);
    log = failOnLog;
    memberLimit = undefined;
  });
  afterEach(async () => {
    await db.update(spaces).set({ name: "Rulark" });
    await close();
  });

  const web = async (person: Person, method: string, path: string, fields: [string, string][] = [], { cookie = "", space = 1 } = {}) => {
    const app = new Hono<WebEnv>();
    app.use(async (c, next) => {
      c.set("person", person);
      await next();
    });
    app.route("/", createWebApp({ reachOf: (p) => reachOf(db, p, "web", undefined, undefined, memberLimit), log, canSignOut: true, sendEmail }));
    const form = { method, headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams([["space", String(space)], ...fields]).toString() };
    const response = await app.fetch(new Request(origin + path, method === "GET" ? { headers: { cookie } } : form));
    return { status: response.status, html: (await response.text()).replaceAll("&#39;", "'").replaceAll("&amp;", "&") };
  };
  const invite = (by: Person, own: Role[], email = "") => web(by, "POST", "/invites", [...own.map((r): [string, string] => ["role", r]), ["access", "whole"], ["email", email]]);
  const tokenIn = (text: string) => /\/join\?token=([0-9a-f]{64})/.exec(text)![1]!;
  const open = (person: Person, token: string) => web(person, "GET", "/join", [], { cookie: `rulark_invite=${token}` });
  const join = (person: Person, token: string) => web(person, "POST", "/join", [["token", token]]);
  const membersOf = async (space = 1) => (await db.select({ id: spaceMembers.userId }).from(spaceMembers).where(eq(spaceMembers.spaceId, space))).map((m) => m.id).sort();
  const NOT_VALID = "This invite is no longer valid.";

  it("by email, the person joins with the roles of the invite, given by who made it, who can also copy the link (RULARK-044 v2, RULARK-045 v2)", async () => {
    const made = await invite(ana, ["builds"], " lead@example.com ");
    expect(made.html).toContain("The invite is on its way to lead@example.com.");
    expect(sent.map((e) => e.to)).toEqual(["lead@example.com"]);
    // The link on the page is the one in the email.
    const token = tokenIn(sent[0]!.text);
    expect(tokenIn(made.html)).toBe(token);
    const page = await open(bruno, token);
    expect(page.html).toMatch(/Join the space Acme\?[^]*ana-dev invited you[^]*take changes to build/);
    expect(await membersOf()).toEqual(["ana"]);
    expect((await join(bruno, token)).html).toContain("You joined Acme");
    expect((await web(ana, "GET", "/settings/members")).html).toMatch(/<h2>Bruno<\/h2><ul class="roles"><li>Builds <span class="soft">given by ana-dev on/);
  });

  it("without a role, the person reads the Rules and asks questions (RULARK-036 v2)", async () => {
    const { id } = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Refunds take 5 days." });
    await join(bruno, tokenIn((await invite(ana, [])).html));
    await web(bruno, "POST", `/rules/${id}/question`, [["target", "1"], ["text", "Working days?"]]);
    expect((await web(bruno, "GET", `/rules/${id}`)).html).toMatch(/Working days\?/);
    expect((await db.execute(sql`select asked_by from version_questions`)).rows).toEqual([{ asked_by: "Bruno" }]);
  });

  it("without an email service, the page offers only the link to copy (RULARK-045 v2)", async () => {
    expect((await web(ana, "GET", "/settings/members")).html).toContain('type="email"');
    sendEmail = undefined;
    expect((await web(ana, "GET", "/settings/members")).html).not.toContain('type="email"');
    expect((await invite(ana, ["writes"], "lead@example.com")).html).toMatch(/Send this link to the person\.[^]*\/join\?token=/);
    expect(await db.select({ email: spaceInvites.email }).from(spaceInvites)).toEqual([{ email: null }]);
  });

  it("when the email cannot be sent, the invite stays with its link, and the log has neither the address nor the token", async () => {
    const lines: string[] = [];
    log = (event, fields) => lines.push(JSON.stringify({ event, ...fields }));
    sendEmail = async ({ to }) => {
      throw Object.assign(new Error(`cannot send to ${to}`), { code: "E_RECIPIENT_SUPPRESSED" });
    };
    const { html } = await invite(ana, [], "lead@example.com");
    expect(html).toContain("Rulark could not send the email to lead@example.com.");
    expect(lines).toEqual([JSON.stringify({ event: "invite.email_failed", error: { code: "E_RECIPIENT_SUPPRESSED", name: "Error" } })]);
    expect((await join(bruno, tokenIn(html))).status).toBe(200);
  });

  it("keeps the ticks and the text of an email that is not one, and makes no invite", async () => {
    const refused = await invite(ana, ["builds"], "lead at example");
    expect(refused).toMatchObject({ status: 422, html: expect.stringMatching(/This is not an email address[^]*value="builds" checked[^]*value="lead at example"/) });
    expect(await db.select().from(spaceInvites)).toEqual([]);
  });

  it("keeps the hash of the token and not the token, and forgets the email once the invite closes", async () => {
    const token = tokenIn((await invite(ana, [], "lead@example.com")).html);
    expect(JSON.stringify(await db.select().from(spaceInvites))).not.toContain(token);
    await join(bruno, token);
    expect(await db.select({ email: spaceInvites.email }).from(spaceInvites)).toEqual([{ email: null }]);
  });

  describe("a link stops working", () => {
    const expectNotValid = async (person: Person, token: string) => {
      for (const answer of [await open(person, token), await join(person, token)]) {
        expect(answer).toMatchObject({ status: 404, html: expect.stringContaining(NOT_VALID) });
        expect(answer.html).not.toContain("Acme");
      }
      expect(await membersOf()).not.toContain(person.userId);
    };

    it("once someone joined with it, who can send the form twice (RULARK-046 v2)", async () => {
      const token = tokenIn((await invite(ana, [])).html);
      await join(bruno, token);
      await expectNotValid(carla, token);
      expect((await join(bruno, token)).html).toContain("You joined Acme");
    });

    it("while the operator blocks the space (RULARK-035 v3)", async () => {
      const token = tokenIn((await invite(ana, [])).html);
      await setSpaceBlocked(db, "SHOP", true);
      const refused = await open(bruno, token);
      expect({ status: refused.status, html: refused.html }).toEqual({ status: 403, html: expect.stringContaining("blocked the space") });
      await setSpaceBlocked(db, "SHOP", false);
      expect((await open(bruno, token)).status).toBe(200);
    });

    it("once an administrator cancels it (RULARK-046 v2)", async () => {
      const token = tokenIn((await invite(ana, [])).html);
      const [{ id }] = (await db.select({ id: spaceInvites.id }).from(spaceInvites)) as [{ id: number }];
      expect((await web(ana, "POST", `/invites/${id}/cancel`)).html).toMatch(/The invite is cancelled[^]*No open invites/);
      expect((await web(ana, "POST", `/invites/${id}/cancel`)).status).toBe(422);
      await expectNotValid(bruno, token);
    });

    it("7 days after it was made (RULARK-046 v2)", async () => {
      const token = tokenIn((await invite(ana, [])).html);
      await db.update(spaceInvites).set({ madeAt: sql`now() - interval '6 days 23 hours'` });
      expect((await open(bruno, token)).status).toBe(200);
      await db.update(spaceInvites).set({ madeAt: sql`now() - interval '8 days'` });
      await expectNotValid(bruno, token);
      expect((await web(ana, "GET", "/settings/members")).html).toContain("No open invites");
      // Making another one erases what is left of it.
      await invite(ana, []);
      expect(await db.select().from(spaceInvites)).toHaveLength(1);
    });

    it("for the second of two people who join at the same moment (RULARK-046 v2)", async () => {
      const token = tokenIn((await invite(ana, [])).html);
      const other: pg.Client = await connectInFirstSpace();
      try {
        const results = await Promise.allSettled([acceptInvite(db, token, "bruno"), acceptInvite(createDb(other), token, "carla")]);
        expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
        expect(results.find((r) => r.status === "rejected")!.reason).toBeInstanceOf(InvalidInvite);
        expect(await membersOf()).toHaveLength(2);
      } finally {
        await other.end();
      }
    });
  });

  it("joining waits for a change to the members of the space, so the two never wait for each other", async () => {
    const token = tokenIn((await invite(ana, [])).html);
    const other: pg.Client = await connectInFirstSpace();
    try {
      // What cancelling does, one step at a time.
      await other.query("begin");
      await other.query("select from spaces where id = 1 for update");
      const joining = acceptInvite(db, token, "bruno").catch((error: unknown) => error);
      await vi.waitFor(async () => expect((await other.query("select from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rowCount).toBe(1));
      await other.query("update space_invites set closed_at = now()");
      await other.query("commit");
      expect(await joining).toBeInstanceOf(InvalidInvite);
    } finally {
      await other.end();
    }
  });

  it("a member who opens a link keeps it for the person it was made for", async () => {
    const token = tokenIn((await invite(ana, [])).html);
    expect((await open(ana, token)).html).toContain("You are in Acme");
    await join(ana, token);
    expect((await join(bruno, token)).html).toContain("You joined Acme");
  });

  it("a person who accepts two invites at the same moment gets the roles of both", async () => {
    const tokens = [tokenIn((await invite(ana, ["writes"])).html), tokenIn((await invite(ana, ["approves"])).html)] as const;
    const others = [await connectInFirstSpace(), await connectInFirstSpace()] as const;
    try {
      // Holds both until each has read its invite, when Bruno is in no space yet.
      await db.execute(sql`begin`);
      await db.execute(sql`select from spaces where id = 1 for update`);
      const joining = tokens.map((token, i) => acceptInvite(createDb(others[i]!), token, "bruno"));
      await vi.waitFor(async () => expect((await db.execute(sql`select from pg_locks where not granted and pg_backend_pid() = any(pg_blocking_pids(pid))`)).rowCount).toBe(2));
      await db.execute(sql`commit`);
      expect(await Promise.all(joining)).toEqual(["Acme", "Acme"]);
    } finally {
      for (const other of others) await other.end();
    }
    expect((await db.select().from(spaceRoles).where(eq(spaceRoles.userId, "bruno"))).map((r) => r.role).sort()).toEqual(["approves", "writes"]);
    expect(await db.select().from(spaceInvites).where(sql`closed_at is null`)).toEqual([]);
  });

  it("a member adds the roles of an invite to theirs, and one with nothing new for them stays open (RULARK-112 v2)", async () => {
    await join(bruno, tokenIn((await invite(ana, ["writes"])).html));
    const same = tokenIn((await invite(ana, ["writes"])).html);
    const more = tokenIn((await invite(ana, ["writes", "approves"])).html);
    const opened = (token: string) => web(bruno, "GET", "/join", [], { cookie: `${INVITE_COOKIE}=${token}` });
    expect((await opened(same)).html).toContain("you do not need it");
    await join(bruno, same);
    expect(await db.select().from(spaceInvites).where(sql`closed_at is null`)).toHaveLength(2);
    expect((await opened(more)).html).toContain("Add to my roles");
    const added = await web(bruno, "POST", "/join", [["token", more], ["member", "1"]]);
    expect(added.html).toContain("You are in Acme");
    expect((await db.select().from(spaceRoles).where(eq(spaceRoles.userId, "bruno"))).map((r) => r.role).sort()).toEqual(["approves", "writes"]);
    expect(await db.select().from(spaceInvites).where(sql`closed_at is null`)).toHaveLength(1);
  });

  it("a form of the Members page changes only the space it names, also when it is sent again", async () => {
    const { id: globex } = await newSpace(db, "Globex", "dora");
    const inBoth = async (person: string) => {
      for (const spaceId of [1, globex]) {
        await db.insert(spaceMembers).values({ spaceId, userId: person }).onConflictDoNothing();
        await db.insert(spaceRoles).values({ spaceId, userId: person, role: "administers" }).onConflictDoNothing();
      }
    };
    await inBoth("ana");
    await inBoth("bruno");
    const inGlobex = { space: globex };
    expect((await web(ana, "GET", `/settings/members?space=${globex}`)).html).toContain("Members of Globex");
    expect((await web(ana, "POST", "/invites", [["access", "whole"]], inGlobex)).html).toMatch(/Members of Globex[^]*The invite is ready/);
    const [made] = await db.select().from(spaceInvites);
    expect(made).toMatchObject({ spaceId: globex });
    expect((await web(ana, "POST", `/invites/${made!.id}/cancel`)).html).toContain("This invite is not open.");
    expect((await web(ana, "POST", "/members/bruno/remove", [], inGlobex)).html).toMatch(/Members of Globex[^]*Bruno is no longer in this space/);
    expect(await membersOf()).toContain("bruno");

    await invite(ana, []);
    expect((await web(ana, "POST", "/members/leave", [], inGlobex)).html).toContain("You left Globex");
    for (const [path, fields] of [["/members/leave", []], ["/members/bruno/remove", []], ["/members/bruno/roles", [["shown", "administers"]]], ["/invites", [["access", "whole"]]], ["/members/bruno/products/SHOP", [["included", "yes"]]], [`/invites/${made!.id}/cancel`, []]] as [string, [string, string][]][]) {
      const again = await web(ana, "POST", path, fields, inGlobex);
      expect({ path, ...again }).toMatchObject({ path, status: 422, html: expect.stringMatching(/Members of Acme[^]*Nothing was changed: you are not a member of the space that this page was for\./) });
      expect(again.html).not.toContain("Globex");
    }
    expect(await membersOf()).toEqual(["ana", "bruno"]);
    expect(await db.select().from(spaceRoles).where(eq(spaceRoles.userId, "bruno"))).toHaveLength(1);
    expect(await db.select().from(spaceInvites).where(sql`closed_at is null`)).toHaveLength(1);
  });

  it("refuses the 21st invite of a person in 24 hours, in all their spaces, and says when they can invite again (RULARK-047 v1)", async () => {
    const { id: globex } = await newSpace(db, "Globex", "dora");
    await db.insert(spaceMembers).values({ spaceId: globex, userId: "ana" });
    await db.insert(spaceRoles).values({ spaceId: globex, userId: "ana", role: "administers" });
    for (let i = 0; i < 20; i++) await makeInvite(db, i < 15 ? 1 : globex, { roles: [], products: null, email: null, by: "ana" });
    await db.update(spaceInvites).set({ madeAt: sql`date_trunc('minute', now()) - interval '1 hour'`, closedAt: sql`now()` });
    const { rows } = await db.execute<{ again: string }>(sql`select to_char((date_trunc('minute', now()) + interval '23 hours') at time zone 'utc', 'YYYY-MM-DD HH24:MI') as again`);
    expect(await invite(ana, [])).toMatchObject({ status: 422, html: expect.stringContaining(`You can invite again after ${rows[0]!.again} UTC.`) });
    // Another person is not held back, and neither is she a day later.
    await makeInvite(db, globex, { roles: [], products: null, email: null, by: "dora" });
    await db.update(spaceInvites).set({ madeAt: sql`now() - interval '25 hours'` });
    expect((await invite(ana, [])).status).toBe(200);
  });

  it("only who administers the space invites, sees the open invites, cancels and removes", async () => {
    await join(bruno, tokenIn((await invite(ana, ["writes", "approves", "builds"])).html));
    await invite(ana, [], "lead@example.com");
    const { html } = await web(bruno, "GET", "/settings/members");
    expect(html).not.toMatch(/lead@example|Invite a person|Remove/);
    const [open] = await db.select({ id: spaceInvites.id }).from(spaceInvites).where(sql`closed_at is null`);
    for (const path of ["/invites", `/invites/${open!.id}/cancel`, "/members/ana/remove"]) {
      expect(await web(bruno, "POST", path, [["access", "whole"]])).toMatchObject({ status: 403, html: expect.stringContaining("You need the Administers role in this space") });
    }
  });

  it("an agent has no tool that invites, removes a person or changes a role (RULARK-031 v1)", async () => {
    const { tools } = await (await connectMcp({ db, log })).listTools();
    expect(tools.length).toBeGreaterThan(10);
    expect(tools.map((t) => t.name).filter((name) => /invite|member|person|role|space/.test(name))).toEqual([]);
  });

  it("the email says who invites, to which space, to do what and what Rulark is, with the name of the space escaped", async () => {
    const link = `${origin}/join?token=abc`;
    const { subject, text, html } = inviteEmail({ to: "lead@example.com", invitedBy: "ana-dev", space: "Johnson & <b>Filhos</b>", partial: false, roles: ["builds"], link });
    expect(subject).toBe("ana-dev invited you to the space Johnson & <b>Filhos</b> on Rulark");
    for (const part of ["ana-dev invited you to the space", "take changes to build", "Rulark keeps a product's Rules", link]) {
      expect(text).toContain(part);
      expect(html.replaceAll("&#39;", "'")).toContain(part);
    }
    expect(html).toContain("Johnson &amp; &lt;b&gt;Filhos&lt;/b&gt;");
    expect(text).not.toMatch(/approve Rules|give roles/);
  });

  describe("leaving", () => {
    beforeEach(async () => join(bruno, tokenIn((await invite(ana, ["approves", "administers"])).html)));

    it("a person who was removed gets the answer for a Rule that does not exist, and their approvals keep their login (RULARK-032 v1)", async () => {
      const { id } = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Refunds take 5 days." });
      await approvePending(db, id, "Bruno");
      // Bruno is still in another space, so the answer is not that he is in none.
      const { id: globex } = await newSpace(db, "Globex", "dora");
      await db.insert(spaceMembers).values({ spaceId: globex, userId: "bruno" });
      expect((await web(bruno, "GET", `/rules/${id}`)).status).toBe(200);
      expect((await web(ana, "POST", "/members/bruno/remove")).html).toContain("Bruno is no longer in this space.");
      const answer = await web(bruno, "GET", `/rules/${id}`);
      expect(answer.status).toBe(404);
      expect(answer.html).toBe((await web(bruno, "GET", "/rules/SHOP-999")).html.replaceAll("SHOP-999", id));
      expect((await web(ana, "GET", `/rules/${id}`)).html).toMatch(/pproved by Bruno/);
    });

    it("a person who was removed, left or lost the Administers role cannot come back with an invite they made (RULARK-046 v2)", async () => {
      const own: [string, string][] = [["shown", "approves"], ["shown", "administers"]];
      const ways: [Person, string, [string, string][]][] = [
        [ana, "/members/bruno/remove", []],
        [bruno, "/members/leave", []],
        [ana, "/members/bruno/roles", [...own, ["role", "approves"]]],
      ];
      for (const [by, path, fields] of ways) {
        const token = tokenIn((await invite(bruno, ["administers"])).html);
        await web(by, "POST", path, fields);
        await db.delete(spaceMembers).where(eq(spaceMembers.userId, "bruno"));
        expect({ path, status: (await join(bruno, token)).status }).toEqual({ path, status: 404 });
        await join(bruno, tokenIn((await invite(ana, ["approves", "administers"])).html));
      }
    });

    it("anyone can leave, except the last administrator (RULARK-032 v1, RULARK-043 v1)", async () => {
      expect((await web(bruno, "POST", "/members/leave")).html).toContain("You left Acme");
      expect((await web(bruno, "GET", "/")).status).toBe(403);
      expect(await web(ana, "POST", "/members/leave")).toMatchObject({ status: 422, html: expect.stringContaining("Make someone else an administrator first, or delete the space.") });
      expect(await membersOf()).toEqual(["ana"]);
    });

    it("the last administrator cannot be removed (RULARK-043 v1)", async () => {
      await web(ana, "POST", "/members/bruno/roles", [["shown", "approves"], ["shown", "administers"]]);
      expect(await web(ana, "POST", "/members/ana/remove")).toMatchObject({ status: 422, html: expect.stringContaining("ana-dev is the only person with the Administers role.") });
    });
  });

  it("nobody joins a Rulark without sign-in", async () => {
    expect((await web(LOCAL_PERSON, "GET", "/settings/members")).html).not.toContain("Invite a person");
    expect((await web(LOCAL_PERSON, "POST", "/invites")).status).toBe(422);
    expect((await web(LOCAL_PERSON, "GET", "/join")).status).toBe(422);
  });

  describe("with a limit of members", () => {
    const limitOf = (most: number): MemberLimit => () => ({ most, more: "More people need the paid plan." });
    const dora: Person = { login: "Dora", userId: "dora" };
    const members = async () => (await web(ana, "GET", "/settings/members")).html;
    const newInvite = async () => tokenIn((await invite(ana, [])).html);

    beforeEach(async () => {
      await db.insert(users).values({ id: "dora", name: "Dora", email: "dora@example.com", githubLogin: "Dora" });
      memberLimit = limitOf(3);
    });

    it("takes a third person and refuses a fourth, who is told why (CLOUD-035, CLOUD-036)", async () => {
      await join(bruno, await newInvite());
      // Invites not yet accepted do not count.
      await newInvite();
      expect((await join(carla, await newInvite())).html).toContain("You joined Acme");
      const token = await newInvite();
      const why = "This space is full: it takes at most 3 people. More people need the paid plan";
      const page = await open(dora, token);
      expect(page.html).toContain(why);
      expect(page.html).not.toContain('action="/join"');
      const refused = await join(dora, token);
      expect(refused.status).toBe(422);
      expect(refused.html).toContain("<h1>You cannot join now</h1>");
      expect(refused.html).toContain(why);
      expect(await membersOf()).toEqual(["ana", "bruno", "carla"]);
      // The invite was not used up, so it works once there is room.
      memberLimit = limitOf(4);
      expect((await join(dora, token)).html).toContain("You joined Acme");
    });

    it("lets a member of a full space gain more from another invite (CLOUD-035)", async () => {
      await join(bruno, await newInvite());
      await join(carla, await newInvite());
      expect((await join(bruno, tokenIn((await invite(ana, ["builds"])).html))).html).toContain("You are in Acme");
    });

    it("does not let two people take the last place at the same moment (CLOUD-035)", async () => {
      await join(bruno, await newInvite());
      const tokens = [await newInvite(), await newInvite()];
      const other = await connectInFirstSpace();
      try {
        const results = await Promise.allSettled([acceptInvite(db, tokens[0]!, "carla", memberLimit), acceptInvite(createDb(other), tokens[1]!, "dora", memberLimit)]);
        expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
        expect(await membersOf()).toHaveLength(3);
      } finally {
        await other.end();
      }
    });

    it("shows the count and the limit to who administers the whole space, and to nobody else (CLOUD-016)", async () => {
      expect(await members()).toContain("1 of 3 people");
      await join(bruno, await newInvite());
      expect(await members()).toContain("2 of 3 people");
      expect((await web(bruno, "GET", "/settings/members")).html).not.toMatch(/of 3 people|\d people/);
      await join(carla, await newInvite());
      expect(await members()).toMatch(/3 of 3 people[^<]*More people need the paid plan/);
      memberLimit = () => ({ most: null });
      expect(await members()).toContain("3 people");
      expect(await members()).not.toContain(" of 3 people");
      memberLimit = undefined;
      expect(await members()).not.toContain("3 people");
    });
  });

});
