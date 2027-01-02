import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type SpaceDb, transaction } from "../src/core/texts";
import { Hono } from "hono";
import type pg from "pg";
import { InvalidMember, setRoles } from "../src/core/members";
import { MissingRole, type Role, roleNames, roles } from "../src/core/roles";
import { getRule } from "../src/core/rules";
import { type Membership, type SpaceActions, spaceActions } from "../src/core/space-actions";
import type { Person } from "../src/core/reach";
import { reachOf } from "../src/core/spaces";
import { createDb } from "../src/db/client";
import { spaceMembers, spaceRoles, users } from "../src/db/schema";
import { createWebApp, type WebEnv } from "../src/web/routes";
import { connect } from "./ci";
import { approvePending, connectInFirstSpace, withTestDb } from "./db";
import { connectAs, failOnLog } from "./mcp-client";
import { takeDelta, changeRule, createRule } from "./core";

const acme = { id: 1, name: "Acme", deletesAt: null };

const origin = "http://rulark.test";

// A block of its own: in the Workers runtime every test file shares one top level, and so its hooks.
describe("roles", () => {
  let db: SpaceDb;
  let close: () => Promise<void>;
  const ana: Person = { login: "Ana", userId: "ana" };
  const beto: Person = { login: "Beto", userId: "beto" };

  beforeEach(async () => {
    ({ db, close } = await withTestDb());
    for (const { login, userId } of [ana, beto]) {
      await db.insert(users).values({ id: userId!, name: login, email: `${userId}@example.com`, githubLogin: login });
      await db.insert(spaceMembers).values({ spaceId: 1, userId: userId! });
    }
    await give(beto, ...roles);
  });
  afterEach(() => close());

  const give = async (person: Person, ...own: Role[]) => {
    await db.delete(spaceRoles).where(sql`user_id = ${person.userId}`);
    for (const role of own) await db.insert(spaceRoles).values({ spaceId: 1, userId: person.userId!, role, givenBy: "Beto" });
  };
  const draft = async (sentence = "Refunds take 5 days.") => (await createRule(db, { product: "SHOP", area: "Checkout", sentence })).id;
  const approved = async (sentence?: string) => (await approvePending(db, await draft(sentence))).id;

  const web = async (person: Person, method: string, path: string, fields: [string, string][] = []) => {
    const app = new Hono<WebEnv>();
    app.use(async (c, next) => {
      c.set("person", person);
      await next();
    });
    app.route("/", createWebApp({ reachOf: (p) => reachOf(db, p, "web"), log: failOnLog, canSignOut: true }));
    const form = { method, headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() };
    const response = await app.fetch(new Request(origin + path, method === "GET" ? {} : form));
    return { status: response.status, html: (await response.text()).replaceAll("&#39;", "'"), location: response.headers.get("location") };
  };

  it("each action of the core asks for its role, whatever the others are (RULARK-036 v2, RULARK-037 v1, RULARK-038 v3, RULARK-039 v2, RULARK-040 v1) (fitness function)", async () => {
    const pending = await draft();
    const built = await approved("Totals include tax.");
    await takeDelta(db, built, { version: 1, by: "Beto" });
    const free = await approved("Mail goes out.");
    await changeRule(db, free, { sentence: "Mail goes out at once.", changeReason: "Why" });
    const { pending: change } = await getRule(db, free);
    const why = "Why";
    // Every action, with the roles that allow it: any of them, or everybody. An action added later has to join.
    const actions: { [A in keyof SpaceActions]: [Role[] | "everybody", (space: SpaceActions) => Promise<unknown>] } = {
      listProducts: ["everybody", (s) => s.listProducts()],
      findProduct: ["everybody", (s) => s.findProduct("SHOP")],
      whichSpace: ["everybody", (s) => s.whichSpace()],
      overview: ["everybody", (s) => s.overview()],
      listCountedProducts: ["everybody", (s) => s.listCountedProducts()],
      getRule: ["everybody", (s) => s.getRule(pending)],
      listApprovable: ["everybody", (s) => s.listApprovable(pending)],
      listRules: ["everybody", (s) => s.listRules({ product: "SHOP" })],
      listOpenQuestions: ["everybody", (s) => s.listOpenQuestions("SHOP")],
      listAreas: ["everybody", (s) => s.listAreas("SHOP")],
      listUntakenDeltas: ["everybody", (s) => s.listUntakenDeltas("SHOP")],
      askQuestion: ["everybody", (s) => s.askQuestion(pending, { version: 1, reason: why })],
      // RULARK-126 v1: marking needs no role.
      setRefinement: ["everybody", (s) => s.setRefinement(pending, true)],
      createRule: [["writes"], (s) => s.createRule({ product: "SHOP", area: "Checkout", sentence: "New." })],
      changeRule: [["writes"], (s) => s.changeRule(pending, { sentence: "New." })],
      withdrawPending: [["writes"], (s) => s.withdrawPending(free, { reason: why })],
      answerQuestion: [["writes"], async (s) => s.answerQuestion(pending, { question: (await s.askQuestion(pending, { version: 1, reason: why })).pending!.questions[0]!.id, answer: "So" })],
      approveRule: [["approves"], (s) => s.approveRule(free, change!)],
      withdrawApproval: [["approves"], (s) => s.withdrawApproval(built, { version: 1, reason: why })],
      setPriority: [["approves"], (s) => s.setPriority(pending, "high")],
      moveRule: [["writes", "approves"], (s) => s.moveRule(pending, "archive", why)],
      archiveRules: [["writes", "approves"], (s) => s.archiveRules([pending], why)],
      takeDelta: [["builds"], (s) => s.takeDelta(free, 1)],
      recordPullRequest: [["builds"], (s) => s.recordPullRequest(built, { version: 1, pullRequest: "https://github.com/acme/shop/pull/1" })],
      releaseDelta: [["builds"], (s) => s.releaseDelta(built, { version: 1, reason: why })],
      exportSpace: [["administers"], (s) => s.exportSpace(undefined)],
      registerProduct: [["administers"], (s) => s.registerProduct({ name: "Mail", prefix: "MAIL" })],
      changeProduct: [["administers"], (s) => s.changeProduct("SHOP", { name: "Books" })],
      restrictProduct: [["administers"], (s) => s.restrictProduct("SHOP", true)],
      limitWithdrawal: [["administers"], (s) => s.limitWithdrawal("SHOP", "always")],
      connectRepository: [["administers"], (s) => s.connectRepository("SHOP", "acme/shop")],
      disconnectRepository: [["administers"], (s) => s.disconnectRepository("SHOP")],
    };
    const membership = (own: Role[]): Membership => ({ login: "Ana", via: "web", roles: { space: new Set(own), products: new Map() } });
    expect(await transaction(db, async (tx) => Object.keys(spaceActions(tx, acme, membership([]))).sort())).toEqual(Object.keys(actions).sort());

    const undo = new Error("undo");
    // Runs the action and takes back what it did. What it answers has to be only data (Call in src/core/space-actions.ts).
    const outcome = async (run: (space: SpaceActions) => Promise<unknown>, own: Role[]) => {
      let result = "done";
      await transaction(db, async (tx) => {
        await run(spaceActions(tx, acme, membership(own))).then(structuredClone).catch((error: Error) => (result = error.message));
        throw undo;
      }).catch((error) => {
        if (error !== undo) throw error;
      });
      return result;
    };
    for (const [action, [needed, run]] of Object.entries(actions)) {
      for (const own of [[], ...roles.map((r) => [r])]) {
        const allowed = needed === "everybody" || needed.some((r) => own.includes(r));
        const refusal = needed === "everybody" ? "" : `You need the ${needed.map((r) => roleNames[r]).join(" or the ")} role in this space`;
        expect({ action, own, result: await outcome(run, own) }).toEqual({ action, own, result: allowed ? "done" : expect.stringContaining(refusal) });
      }
    }
  });

  it("offers to review what waits only to who approves (RULARK-216 v1)", async () => {
    const id = await draft();
    await give(ana, "writes");
    const without = (await web(ana, "GET", "/")).html;
    expect(without).toContain("1 Rule waits for approval");
    expect(without).not.toContain(`href="/rules/${id}?product=SHOP"`);
    await give(ana, "approves");
    expect((await web(ana, "GET", "/")).html).toContain(`href="/rules/${id}?product=SHOP"`);
  });

  describe("moving a Rule", () => {
    const as = <T>(own: Role[], run: (space: SpaceActions) => Promise<T>) => transaction(db, (tx) => run(spaceActions(tx, acme, { login: "Ana", via: "web", roles: { space: new Set(own), products: new Map() } })));

    it("out of the active ones and back belongs to who approves, once it was approved (RULARK-062 v3)", async () => {
      const id = await approved();
      await expect(as(["writes"], (s) => s.moveRule(id, "archive", "Why"))).rejects.toThrow("You need the Approves role");
      await as(["approves"], (s) => s.moveRule(id, "archive", "Why"));
      await expect(as(["writes"], (s) => s.moveRule(id, "unarchive", "Why"))).rejects.toThrow("You need the Approves role");
      expect(await as(["approves"], (s) => s.moveRule(id, "unarchive", "Why"))).toMatchObject({ place: "active", moves: [{ movedBy: "Ana" }, { movedBy: "Ana" }] });
    });

    it("out of the active ones belongs to who approves after the approval was withdrawn too (RULARK-062 v3)", async () => {
      const id = await approved();
      await as(["approves"], (s) => s.withdrawApproval(id, { version: 1, reason: "Not wanted." }));
      await expect(as(["writes"], (s) => s.moveRule(id, "archive", "Why"))).rejects.toThrow(`${id} was approved before. You need the Approves role`);
      expect(await as(["approves"], (s) => s.moveRule(id, "archive", "Why"))).toMatchObject({ place: "archived" });
    });

    it("to the icebox and back belongs to who approves (RULARK-038 v3)", async () => {
      const id = await draft();
      await expect(as(["writes"], (s) => s.moveRule(id, "put_in_icebox", "Why"))).rejects.toThrow("You need the Approves role");
      await as(["approves"], (s) => s.moveRule(id, "put_in_icebox", "Why"));
      await expect(as(["writes"], (s) => s.moveRule(id, "take_out_of_icebox", "Why"))).rejects.toThrow("You need the Approves role");
      // The archive is no way around it.
      await expect(as(["writes"], (s) => s.moveRule(id, "archive", "Why"))).rejects.toThrow(`${id} is in the icebox. You need the Approves role`);
    });

    it("together with others archives none when one of them needs another role, and names it (RULARK-062 v3)", async () => {
      const [mine, decided] = [await draft(), await approved("Totals include tax.")];
      await expect(as(["writes"], (s) => s.archiveRules([mine, decided], "Why"))).rejects.toThrow(new RegExp(`^${decided} has an approved version. You need the Approves role`));
      expect((await getRule(db, mine)).place).toBe("active");
    });
  });

  it("an agent can do what the person can, and loses a role with them (RULARK-030 v1, RULARK-011 v2)", async () => {
    const id = await approved();
    await give(ana, "builds");
    const agent = await connectAs(db, ana);
    expect(await agent.callTool({ name: "change_rule", arguments: { id, sentence: "New.", changeReason: "Why" } })).toMatchObject({
      isError: true,
      content: [{ text: "You need the Writes role in this space to change a Rule. Someone who administers the space can give it to you. You can ask a question on a Rule without any role." }],
    });
    expect((await agent.callTool({ name: "take_delta", arguments: { id, version: 1 } })).structuredContent).toMatchObject({ takes: [{ takenBy: "Ana" }] });
    await give(ana);
    expect(await agent.callTool({ name: "release_delta", arguments: { id, version: 1, reason: "Why" } })).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("the Builds role") }] });
    expect((await getRule(db, id)).takes).toMatchObject([{ releasedAt: null }]);
  });

  it("an agent of a person who only builds cannot set a priority (RULARK-038 v3)", async () => {
    const id = await approved();
    await give(ana, "builds");
    const refused = await (await connectAs(db, ana)).callTool({ name: "set_priority", arguments: { id, priority: "high" } });
    expect(refused).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("the Approves role") }] });
    expect((await getRule(db, id)).priority).toBe("normal");
  });

  describe("the web app", () => {
    // The names of the actions on the page of a Rule.
    const offered = (html: string) => [...html.matchAll(/<summary class="button[^>]*aria-label="([^:"]+): |<button type="submit" class="button main">\s*(Approve) /g)].map((m) => m[1] ?? m[2]).sort();

    it("offers each person only the actions of their roles, and everybody the question (RULARK-036 v2, RULARK-037 v1, RULARK-040 v1)", async () => {
      const id = await approved();
      await changeRule(db, id, { sentence: "Refunds take 2 days.", changeReason: "Why" });
      const waiting = await draft("Totals include tax.");
      const both = async () => [offered((await web(ana, "GET", `/rules/${id}`)).html), offered((await web(ana, "GET", `/rules/${waiting}`)).html)];
      expect(await both()).toEqual([["Ask"], ["Ask"]]);
      await give(ana, "builds", "administers");
      expect(await both()).toEqual([["Ask"], ["Ask"]]);
      await give(ana, "writes");
      expect(await both()).toEqual([["Ask", "Withdraw"], ["Archive", "Ask"]]);
      await give(ana, "approves");
      expect(await both()).toEqual([["Approve", "Archive", "Ask", "Withdraw approval"], ["Approve", "Archive", "Ask", "Icebox"]]);
    });

    it("refuses what it does not offer, keeps what the person wrote, and changes nothing (RULARK-038 v3)", async () => {
      const id = await draft();
      await give(ana, "writes");
      const { sentence, examples, reason, changeReason } = (await getRule(db, id)).pending!;
      const approval = await web(ana, "POST", `/rules/${id}/approve`, [["reviewed", JSON.stringify({ sentence, examples, reason, changeReason })]]);
      expect(approval).toMatchObject({ status: 403, html: expect.stringContaining("Nothing was changed: You need the Approves role in this space to approve a version.") });
      const move = await web(ana, "POST", `/rules/${id}/put_in_icebox`, [["text", "Not this year"]]);
      expect(move).toMatchObject({ status: 422, html: expect.stringMatching(/You need the Approves role[^]*What you wrote:[^]*Not this year/) });
      expect(await getRule(db, id)).toMatchObject({ status: "pending", place: "active" });
    });

    it("shows the products without a way to change them (RULARK-040 v1)", async () => {
      await connect(db);
      const { html } = await web(ana, "GET", "/settings/products/SHOP");
      expect(html).toMatch(/<h1>Bookshop<\/h1>[^]*acme\/shop/);
      expect(html).not.toMatch(/method="post" action="\/(products|members)/);
      expect(await web(ana, "POST", "/products/SHOP/repository/disconnect")).toMatchObject({ status: 403, html: expect.stringContaining("You need the Administers role in this space to disconnect a repository.") });
      expect((await web(beto, "GET", "/settings/products/SHOP")).html).toContain("acme/shop");
    });
  });

  describe("the members page", () => {
    const submit = (by: Person, member: Person, shown: Role[], own: Role[]) =>
      web(by, "POST", `/members/${member.userId}/roles`, [["space", "1"], ...shown.map((r): [string, string] => ["shown", r]), ...own.map((r): [string, string] => ["role", r])]);
    // Saves from a page opened just now.
    const save = async (by: Person, member: Person, ...own: Role[]) =>
      submit(by, member, (await db.select().from(spaceRoles).where(sql`user_id = ${member.userId}`)).map((r) => r.role), own);

    it("lets an administrator change roles, and shows everybody who gave each one and when (RULARK-044 v2)", async () => {
      expect((await save(beto, ana, "writes", "administers")).location).toBe("/settings/members?space=1&saved=ana");
      expect((await web(beto, "GET", "/settings/members?space=1&saved=ana")).html).toContain("The roles of Ana are saved.");
      await db.update(spaceRoles).set({ givenAt: new Date("2026-12-01T10:00:00Z") });
      // A role that stays keeps who gave it.
      await save(ana, ana, "writes", "administers", "approves");
      await give(beto, "administers");
      await save(ana, beto);
      const { html } = await web(beto, "GET", "/settings/members");
      expect(html).toMatch(/<h2>Ana<\/h2><ul class="roles"><li>Writes <span class="soft">given by Beto on <time datetime="2026-12-01T10:00:00.000Z">/);
      expect(html).toMatch(/<li>Approves <span class="soft">given by Ana on /);
      expect(html).toMatch(/<h2>Beto \(you\)<\/h2><p class="soft">No role<\/p>/);
      expect(html).not.toMatch(/action="\/(members\/[^"]+\/(roles|remove)|invites[^"]*)"/);
    });

    it("refuses a person without the Administers role, and a person outside the space (RULARK-040 v1)", async () => {
      await give(ana, "writes", "approves", "builds");
      expect(await save(ana, ana, "administers")).toMatchObject({ status: 403, html: expect.stringContaining("You need the Administers role in this space to change roles.") });
      await db.insert(users).values({ id: "carla", name: "Carla", email: "carla@example.com" });
      expect(await save(beto, { login: "Carla", userId: "carla" }, "writes")).toMatchObject({ status: 422, html: expect.stringMatching(/role="status"[^]*This person is not a member of the space\./) });
      expect(await db.select().from(spaceRoles).where(sql`user_id = 'carla'`)).toEqual([]);
    });

    it("does not undo unseen what someone else changed, and keeps the ticks", async () => {
      const refused = await submit(beto, ana, ["writes"], ["writes", "builds"]);
      expect(refused).toMatchObject({ status: 422, html: expect.stringContaining("the roles of Ana changed after you opened this page") });
      expect(refused.html).toMatch(/value="builds" checked/);
      expect(await db.select().from(spaceRoles).where(sql`user_id = 'ana'`)).toEqual([]);
    });

    it("keeps the last administrator (RULARK-043 v1)", async () => {
      expect(await save(beto, beto, "writes")).toMatchObject({ status: 422, html: expect.stringContaining("Beto is the only person with the Administers role. Give it to someone else first, or delete the space.") });
      await save(beto, ana, "administers");
      expect((await save(beto, beto, "writes")).status).toBe(303);
    });

    it("disables what would leave the space without an administrator, and says why (RULARK-336 v1)", async () => {
      const why = "You are the only person with the Administers role. Give it to someone else first, or delete the space.";
      const locked = async () => (await web(beto, "GET", "/settings/members")).html;
      const html = await locked();
      expect(html).toMatch(/value="administers" checked="" disabled=""/);
      expect(html).toContain('<input type="hidden" name="role" value="administers"/>');
      expect(html).toMatch(/<button type="submit" class="button main" disabled="" aria-describedby="cannot-leave">/);
      expect(html.split(why)).toHaveLength(3);
      await save(beto, ana, "administers");
      expect(await locked()).not.toMatch(/ disabled=""|only person/);
    });

    it("keeps one of two administrators who remove each other at once (RULARK-043 v1)", async () => {
      await give(ana, "administers");
      const other: pg.Client = await connectInFirstSpace();
      try {
        const results = await Promise.allSettled([
          setRoles(db, 1, { member: "beto", roles: [], shown: [...roles], by: { login: "Ana", userId: "ana" } }),
          setRoles(createDb(other), 1, { member: "ana", roles: [], shown: ["administers"], by: { login: "Beto", userId: "beto" } }),
        ]);
        const refused = results.filter((r) => r.status === "rejected");
        expect(refused).toHaveLength(1);
        expect([MissingRole, InvalidMember].some((e) => refused[0]!.reason instanceof e)).toBe(true);
      } finally {
        await other.end();
      }
    });
  });

  it("the person who creates a space starts with the four roles", async () => {
    await db.delete(spaceMembers);
    await db.execute(sql`select rulark_create_space('Globex', 'ana')`);
    const { members } = await reachOf(db, ana, "web").members.list();
    expect(members).toMatchObject([{ login: "Ana" }]);
    expect(members[0]!.roles.map((r) => [r.role, r.givenBy]).sort()).toEqual(["administers", "approves", "builds", "writes"].map((r) => [r, "Ana"]));
  });
});
