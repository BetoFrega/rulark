import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registerProduct, restrictProduct } from "../src/core/products";
import { type Role, roles } from "../src/core/roles";
import { getRule } from "../src/core/rules";
import { type Person, reachOf } from "../src/core/spaces";
import type { SpaceDb } from "../src/core/texts";
import { productMembers, productRoles, spaceInvites, spaceMembers, spaceRoles, spaces, users } from "../src/db/schema";
import { products } from "../src/db/space-schema";
import type { Email } from "../src/web/invite-email";
import { createWebApp, type WebEnv } from "../src/web/routes";
import { createRule } from "./core";
import { inReadableSpace, newSpace, withTestDb } from "./db";
import { connectAs, failOnLog } from "./mcp-client";

const origin = "http://rulark.test";

// A block of its own: in the Workers runtime every test file shares one top level, and so its hooks.
describe("access to some products", () => {
  let db: SpaceDb;
  let close: () => Promise<void>;
  let sent: Email[];
  // Beto administers Acme, which has Bookshop (SHOP) and Toys (TOYS), each with one pending Rule. Ana and Bruno are in no space yet.
  const beto: Person = { login: "Beto", userId: "beto" };
  const ana: Person = { login: "Ana", userId: "ana" };
  const bruno: Person = { login: "Bruno", userId: "bruno" };

  beforeEach(async () => {
    ({ db, close } = await withTestDb());
    await db.update(spaces).set({ name: "Acme" });
    for (const { login, userId } of [beto, ana, bruno]) await db.insert(users).values({ id: userId!, name: login, email: `${userId}@example.com`, githubLogin: login });
    await join(beto, [...roles]);
    await registerProduct(db, { name: "Toys", prefix: "TOYS" });
    await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Refunds take 5 days." });
    await createRule(db, { product: "TOYS", area: "Play", sentence: "Toys are safe." });
    sent = [];
  });
  afterEach(async () => {
    await db.update(spaces).set({ name: "Rulark" });
    await close();
  });

  const join = async ({ userId }: Person, own: Role[], whole = true) => {
    await db.insert(spaceMembers).values({ spaceId: 1, userId: userId!, whole });
    for (const role of own) await db.insert(spaceRoles).values({ spaceId: 1, userId: userId!, role, givenBy: "Beto" });
  };
  const include = async ({ userId }: Person, prefix: string, ...own: Role[]) => {
    const [product] = await db.select({ id: products.id }).from(products).where(eq(products.prefix, prefix));
    const row = { spaceId: 1, userId: userId!, productId: product!.id };
    await db.insert(productMembers).values(row);
    for (const role of own) await db.insert(productRoles).values({ ...row, role, givenBy: "Beto" });
  };
  const web = async (person: Person, method: string, path: string, fields: [string, string][] = [], cookie = "") => {
    const app = new Hono<WebEnv>();
    app.use(async (c, next) => {
      c.set("person", person);
      await next();
    });
    app.route("/", createWebApp({ reachOf: (p) => reachOf(db, p, "web"), log: failOnLog, canSignOut: true, sendEmail: async (email) => void sent.push(email) }));
    const form = { method, headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams([["space", "1"], ...fields]).toString() };
    const response = await app.fetch(new Request(origin + path, method === "GET" ? { headers: { cookie } } : form));
    return { status: response.status, html: (await response.text()).replaceAll("&#39;", "'").replaceAll("&amp;", "&"), location: response.headers.get("location") };
  };
  const seen = (person: Person) => reachOf(db, person, "web").own(async (space) => (await space.listProducts()).map((p) => p.prefix));
  const tokenIn = (html: string) => /\/join\?token=([0-9a-f]{64})/.exec(html)![1]!;
  const inviteTo = (by: Person, prefixes: string[], own: Role[] = [], email = "") =>
    web(by, "POST", "/invites", [["access", "products"], ...prefixes.map((p): [string, string] => ["product", p]), ...own.map((r): [string, string] => ["role", r]), ["email", email]]);
  const accept = (person: Person, token: string) => web(person, "POST", "/join", [["token", token]]);

  it("a person has the roles on the space and those on the product together, and the latter nowhere else (RULARK-041 v1)", async () => {
    await join(ana, ["writes"]);
    await include(ana, "SHOP", "approves");
    const buttons = async (id: string) => {
      const { html } = await web(ana, "GET", `/rules/${id}`);
      return { approve: html.includes(`Approve ${id}`), prioritize: html.includes(`/rules/${id}/priority`), icebox: html.includes(`Icebox: ${id}`), archive: html.includes(`Archive: ${id}`) };
    };
    expect(await buttons("SHOP-001")).toEqual({ approve: true, prioritize: true, icebox: true, archive: true });
    expect(await buttons("TOYS-001")).toEqual({ approve: false, prioritize: false, icebox: false, archive: true });
    const reach = reachOf(db, ana, "web");
    await reach.at("TOYS")((space) => space.changeRule("TOYS-001", { sentence: "Toys are very safe." }));
    const { pending } = await getRule(db, "TOYS-001");
    await expect(reach.at("TOYS")((space) => space.approveRule("TOYS-001", pending!))).rejects.toThrow("You need the Approves role");
    await reach.at("SHOP")(async (space) => space.approveRule("SHOP-001", (await space.getRule("SHOP-001")).pending!));
    expect((await getRule(db, "SHOP-001")).approved).toMatchObject({ approvedBy: "Ana" });
    await expect(reach.at("TOYS")((space) => space.setPriority("TOYS-001", "high"))).rejects.toThrow("You need the Approves role");
    // A product that is not restricted needs no other step.
    await registerProduct(db, { name: "Mail", prefix: "MAIL" });
    await reach.at("MAIL")((space) => space.createRule({ product: "MAIL", area: "Sending", sentence: "Mail goes out." }));
  });

  it("answers a wrong or missing prefix with the products to choose from to who has the role on only one product", async () => {
    await join(ana, [], false);
    await include(ana, "SHOP", "writes");
    for (const product of ["TOYS", "SHPO", ""]) {
      await expect(reachOf(db, ana, "web").at(product)((space) => space.createRule({ product, area: "Rules", sentence: "Books are fun." }))).rejects.toThrow(/ The products are: Bookshop \(SHOP\)\.$/);
    }
  });

  it("a role on the space holds in a restricted product once the person is included with no role (RULARK-041 v1, RULARK-036 v2)", async () => {
    await join(ana, ["writes"]);
    await join(bruno, []);
    await restrictProduct(db, "SHOP", true);
    for (const person of [ana, bruno]) {
      expect(await seen(person)).toEqual(["TOYS"]);
      expect((await web(beto, "POST", `/members/${person.userId}/products/SHOP`, [["included", "yes"]])).location).toBe(`/settings/products/SHOP?people=${person.userId}`);
      expect(await seen(person)).toEqual(["SHOP", "TOYS"]);
    }
    await reachOf(db, ana, "web").at("SHOP")((space) => space.changeRule("SHOP-001", { sentence: "Refunds take 2 days." }));
    await reachOf(db, bruno, "web").at("SHOP")((space) => space.askQuestion("SHOP-001", { version: 1, reason: "Why?" }));
    expect((await web(bruno, "GET", "/rules/SHOP-001")).html).not.toMatch(/Approve SHOP-001|Archive: SHOP-001/);
  });

  it("who administers only one product connects its repository and registers none (RULARK-040 v1)", async () => {
    await join(ana, [], false);
    await include(ana, "SHOP", "administers");
    expect((await web(ana, "POST", "/products/SHOP/repository", [["repository", "acme/shop"]])).status).toBe(303);
    const { html } = await web(ana, "GET", "/settings/products/SHOP");
    expect(html).toContain("connected by Ana");
    expect(html).not.toMatch(/Toys|Register a product/);
    expect((await web(ana, "POST", "/products", [["name", "Mail"], ["prefix", "MAIL"]])).status).toBe(403);
  });

  it("lets only who administers a product choose on its Settings page until when its approvals can be withdrawn (RULARK-123 v1)", async () => {
    await join(ana, []);
    await include(ana, "SHOP", "administers");
    await join(bruno, ["writes"]);
    const set = (who: typeof ana, until: string) => web(who, "POST", "/products/SHOP/withdrawal", [["until", until]]);
    expect((await set(bruno, "always")).status).toBe(403);
    expect((await set(ana, "whenever")).status).toBe(422);
    expect((await web(ana, "GET", "/settings/products/SHOP")).html).toContain("The approval of a version of Bookshop can be withdrawn until it is Merged.");
    expect((await set(ana, "taken")).location).toBe("/settings/products/SHOP?withdrawal=SHOP");
    expect((await web(ana, "GET", "/settings/products/SHOP?withdrawal=SHOP")).html).toContain("can be withdrawn until someone takes it to build.");
  });

  describe("a restricted product", () => {
    it("disappears at once for who was not included, and not for who administers the space (RULARK-061 v2)", async () => {
      await join(ana, []);
      await include(ana, "SHOP", "administers");
      await join(bruno, ["writes"]);
      expect((await web(bruno, "POST", "/products/SHOP/restriction", [["restricted", "yes"]])).status).toBe(403);
      expect((await web(ana, "POST", "/products/SHOP/restriction", [["restricted", "yes"]])).location).toBe("/settings/products/SHOP?restriction=SHOP");
      expect((await web(ana, "GET", "/settings/products/SHOP?restriction=SHOP")).html).toContain("Bookshop is restricted: only the people included in it");
      expect(await seen(bruno)).toEqual(["TOYS"]);
      expect(await seen(beto)).toEqual(["SHOP", "TOYS"]);
      expect((await web(ana, "POST", "/products/SHOP/restriction")).status).toBe(422);
      expect(await seen(bruno)).toEqual(["TOYS"]);
      await web(ana, "POST", "/products/SHOP/restriction", [["restricted", "no"]]);
      expect(await seen(bruno)).toEqual(["SHOP", "TOYS"]);
    });

    it("can start restricted, also through an agent, which has no tool to change that later (RULARK-061 v2)", async () => {
      await join(bruno, []);
      await web(beto, "POST", "/products", [["name", "Mail"], ["prefix", "MAIL"], ["restricted", "yes"]]);
      const agent = await connectAs(db, beto);
      await agent.callTool({ name: "register_product", arguments: { name: "Games", prefix: "GAMES", restricted: true } });
      expect(await seen(bruno)).toEqual(["SHOP", "TOYS"]);
      expect(await seen(beto)).toEqual(["SHOP", "GAMES", "MAIL", "TOYS"]);
      const { tools } = await agent.listTools();
      expect(tools.filter((t) => "restricted" in (t.inputSchema.properties ?? {})).map((t) => t.name)).toEqual(["register_product"]);
      expect(JSON.stringify(await agent.callTool({ name: "change_product", arguments: { product: "GAMES", restricted: false } }))).not.toContain('"restricted":false');
      expect(await seen(bruno)).toEqual(["SHOP", "TOYS"]);
    });
  });

  it("who administers only one product renames it, and changes its prefix before its first Rule (RULARK-115 v1)", async () => {
    await registerProduct(db, { name: "Mail", prefix: "MAIL" });
    await join(ana, [], false);
    await include(ana, "MAIL", "administers");
    await reachOf(db, ana, "web").at("MAIL")((s) => s.changeProduct("MAIL", { name: "Post", prefix: "POST" }));
    expect((await db.execute(sql`select name from space_1.products where prefix = 'POST'`)).rows).toHaveLength(1);
  });

  it("a refusal does not name a product or a Rule that the person cannot see (RULARK-042 v1, RULARK-138 v1)", async () => {
    await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Totals include tax.", idempotencyKey: "one" });
    await registerProduct(db, { name: "Mail", prefix: "MAIL" });
    await join(ana, [], false);
    await include(ana, "MAIL", ...roles);
    const as = reachOf(db, ana, "web").at("MAIL");
    await expect(as((s) => s.changeProduct("MAIL", { prefix: "SHOP" }))).rejects.toThrow("The prefix SHOP is taken. Choose another one.");
    await expect(as((s) => s.createRule({ product: "MAIL", area: "Sending", sentence: "Mail goes out.", idempotencyKey: "one" }))).rejects.toThrow("The idempotency key one is already used.");
  });

  it("in several spaces, a product the person cannot see answers like one that nobody has (RULARK-042 v1)", async () => {
    // Globex has a higher number than Acme, so a request that names no product goes to Acme.
    const { id } = await newSpace(db, "Globex", "carla");
    await inReadableSpace(db, id, async (tx) => {
      await registerProduct(tx, { name: "Mail", prefix: "MAIL", restricted: true });
      await registerProduct(tx, { name: "Games", prefix: "GAMES" });
    });
    await join(ana, []);
    await db.insert(spaceMembers).values({ spaceId: id, userId: "ana" });
    const answer = async (prefix: string) => JSON.stringify(await (await connectAs(db, ana)).callTool({ name: "list_rules", arguments: { product: prefix } }));
    expect(await answer("MAIL")).toBe((await answer("NOBODY")).replace("NOBODY", "MAIL"));
    expect(await answer("MAIL")).toContain("Bookshop (SHOP)");
    expect(await answer("GAMES")).toContain('"rules":[]');

    const hidden = (await inReadableSpace(db, id, (tx) => createRule(tx, { product: "MAIL", area: "Sending", sentence: "Mail goes out." }))).id;
    const batch = await (await connectAs(db, ana)).callTool({ name: "get_rules", arguments: { ids: [hidden] } });
    expect(batch.structuredContent).toEqual({ rules: [], notFound: [hidden], leftOut: [] });
  });

  describe("the members page", () => {
    it("shows the roles on a product only to who sees it, and nobody who is only in the others (RULARK-042 v1, RULARK-044 v2, RULARK-117 v1)", async () => {
      await join(ana, [], false);
      await include(ana, "TOYS", "builds");
      await join(bruno, [], false);
      await include(bruno, "SHOP");
      await include(beto, "SHOP", "writes");
      const page = (await web(ana, "GET", "/settings/members")).html;
      expect(page).toMatch(/<h2>Ana \(you\)<\/h2><p class="soft">Only in some products<\/p><h3>On <a href="\/settings\/products\/TOYS">Toys<\/a><\/h3><ul class="roles"><li>Builds <span class="soft">given by Beto on /);
      expect(page).toContain("<h2>Beto</h2>");
      expect(page).not.toMatch(/Bruno|Bookshop|<summary class="button small" aria-label="Change/);
      const all = (await web(beto, "GET", "/settings/members")).html;
      expect(all).toMatch(/<h2>Bruno<\/h2><p class="soft">Only in some products<\/p><h3>On <a href="\/settings\/products\/SHOP">Bookshop<\/a><\/h3><p class="soft">No role<\/p>/);
    });

    it("lets who administers one product change its people, and no other, also by hand (RULARK-040 v1, RULARK-041 v1)", async () => {
      await join(ana, [], false);
      await include(ana, "SHOP", "administers");
      await join(bruno, []);
      const page = (await web(ana, "GET", "/settings/products/SHOP")).html;
      expect(page).toContain('action="/members/bruno/products/SHOP"');
      const members = (await web(ana, "GET", "/settings/members")).html;
      expect(page + members).not.toMatch(/products\/TOYS|members\/bruno\/(roles|remove)/);
      expect((await web(ana, "POST", "/members/bruno/products/SHOP", [["role", "writes"]])).status).toBe(303);
      expect(await db.select().from(productRoles).where(eq(productRoles.userId, "bruno"))).toMatchObject([{ role: "writes", givenBy: "Ana" }]);
      expect(await web(ana, "POST", "/members/bruno/products/TOYS", [["role", "writes"]])).toMatchObject({ status: 422, html: expect.stringContaining("No product of this space has the prefix TOYS.") });
      expect((await web(ana, "POST", "/members/bruno/roles", [["role", "writes"]])).status).toBe(403);
      expect((await web(ana, "POST", "/members/bruno/remove")).status).toBe(403);
      expect((await inviteTo(ana, ["SHOP", "TOYS"])).status).toBe(422);
      expect((await web(ana, "POST", "/invites", [["access", "whole"]])).status).toBe(403);
      expect(await db.select().from(productRoles).where(eq(productRoles.userId, "bruno"))).toHaveLength(1);
    });

    it("does not tell who administers one product whether a person it leaves out has another one (RULARK-042 v1)", async () => {
      await join(ana, [], false);
      await include(ana, "SHOP", "administers");
      await join(bruno, [], false);
      const takeOut = async () => {
        await include(bruno, "SHOP");
        const { status, html } = await web(ana, "POST", "/members/bruno/products/SHOP", [["was", "included"]]);
        return { status, html };
      };
      await include(bruno, "TOYS");
      const stays = await takeOut();
      expect(stays.html).toContain("Bruno is no longer included in Bookshop.");
      await db.delete(productMembers).where(eq(productMembers.userId, "bruno"));
      expect(await takeOut()).toEqual(stays);
      expect(await db.select().from(spaceMembers).where(eq(spaceMembers.userId, "bruno"))).toEqual([]);
    });

    it("does not undo unseen what someone else changed on a product", async () => {
      await join(ana, []);
      await include(ana, "SHOP", "writes");
      const refused = await web(beto, "POST", "/members/ana/products/SHOP", [["role", "builds"]]);
      expect(refused).toMatchObject({ status: 422, html: expect.stringContaining("the roles of Ana changed after you opened this page") });
      expect((await web(beto, "POST", "/members/ana/products/SHOP", [["was", "included"], ["shown", "writes"], ["included", "yes"], ["role", "builds"]])).status).toBe(303);
      expect(await db.select().from(productRoles).where(eq(productRoles.userId, "ana"))).toMatchObject([{ role: "builds", givenBy: "Beto" }]);
    });

    it("refuses to take a person out while a role of theirs is still ticked, and tells who leaves that they left", async () => {
      await join(ana, [], false);
      await include(ana, "SHOP", "administers");
      const save = (fields: [string, string][]) => web(ana, "POST", "/members/ana/products/SHOP", [["was", "included"], ["shown", "administers"], ...fields]);
      expect(await save([["role", "administers"]])).toMatchObject({ status: 422, html: expect.stringContaining("untick their roles on it too") });
      expect(await seen(ana)).toEqual(["SHOP"]);
      expect(await save([])).toMatchObject({ status: 200, html: expect.stringContaining("You left Acme") });
      await expect(seen(ana)).rejects.toThrow("You are not in any space");
    });

    it("takes a person out of the space with their last product, after the page warned of it (RULARK-114 v2)", async () => {
      await join(ana, [], false);
      await include(ana, "SHOP");
      await include(ana, "TOYS");
      // The same words with two products as with one, so they tell nothing about the others.
      expect((await web(beto, "GET", "/settings/products/SHOP")).html).toContain("With Included and every role unticked, Ana also leaves the space if Bookshop is the only product they are in.");
      const leave = (prefix: string) => web(beto, "POST", `/members/ana/products/${prefix}`, [["was", "included"]]);
      const first = await leave("SHOP");
      expect(first.html).toContain("Ana is no longer included in Bookshop.");
      expect(first.html).not.toContain("no longer in this space");
      expect(await seen(ana)).toEqual(["TOYS"]);
      expect((await leave("TOYS")).html).toContain("Ana had access to no other product, and is no longer in this space.");
      await expect(seen(ana)).rejects.toThrow("You are not in any space");
    });
  });

  it("after an approval, goes on only to a Rule that the person can approve (RULARK-041 v1)", async () => {
    await join(ana, []);
    await include(ana, "SHOP", "approves");
    const reviewed = /name="reviewed" value="([^"]*)"/.exec((await web(ana, "GET", "/rules/SHOP-001")).html)![1]!.replaceAll("&quot;", "\"");
    expect((await web(ana, "POST", "/rules/SHOP-001/approve", [["reviewed", reviewed]])).location).toBe("/rules/SHOP-001?result=approved");
  });

  describe("an invite to one product", () => {
    it("gives access to it and to nothing else, and its email names the space and not the product (RULARK-042 v1, RULARK-045 v2, RULARK-048 v3)", async () => {
      const made = await inviteTo(beto, ["SHOP"], ["builds"], "ana@example.com");
      expect(made.html).toMatch(/Builds\s*, only on Bookshop\. Made by/);
      expect(sent[0]!.text).toMatch(/to the space Acme on Rulark[^]*In some products of this space you will be able to:[^]*take changes to build/);
      expect(JSON.stringify(sent)).not.toMatch(/Bookshop|SHOP/);
      const token = tokenIn(made.html);
      const page = await web(ana, "GET", "/join", [], `rulark_invite=${token}`);
      expect(page.html).toContain("In some products of this space you will be able to:");
      expect(page.html).not.toContain("Bookshop");
      expect((await accept(ana, token)).status).toBe(200);
      const own = await reachOf(db, ana, "web").own(async (s) => ({ products: (await s.listProducts()).map((p) => p.prefix), rules: (await s.listRuleRecords()).map((r) => r.rule.id), counted: [...(await s.countRules()).keys()] }));
      expect(own).toEqual({ products: ["SHOP"], rules: ["SHOP-001"], counted: ["SHOP"] });
      const agent = await connectAs(db, ana);
      expect(JSON.stringify(await agent.callTool({ name: "get_rule", arguments: { id: "TOYS-001" } }))).toContain("TOYS-001 does not exist.");
      expect(await db.select().from(productRoles)).toMatchObject([{ userId: "ana", role: "builds", givenBy: "Beto" }]);
    });

    it("includes a member of the whole space who sees the product and was not included, and is used up (RULARK-112 v2)", async () => {
      await join(ana, []);
      const token = tokenIn((await inviteTo(beto, ["SHOP"])).html);
      expect((await accept(ana, token)).status).toBe(200);
      expect(await db.select().from(productMembers)).toMatchObject([{ userId: "ana" }]);
      expect((await accept(bruno, token)).status).toBe(404);
    });

    it("adds to what a member has, and one to the whole space opens it to who was only in a product", async () => {
      await accept(ana, tokenIn((await inviteTo(beto, ["SHOP"])).html));
      const second = tokenIn((await inviteTo(beto, ["TOYS"], ["writes"])).html);
      await accept(ana, second);
      expect(await seen(ana)).toEqual(["SHOP", "TOYS"]);
      // Sending the form twice is no failure.
      expect((await accept(ana, second)).status).toBe(200);
      // One with a new role is for a person who is already in the product too.
      await accept(ana, tokenIn((await inviteTo(beto, ["TOYS"], ["writes", "builds"])).html));
      expect((await db.select().from(productRoles)).map((r) => r.role).sort()).toEqual(["builds", "writes"]);
      await registerProduct(db, { name: "Mail", prefix: "MAIL" });
      expect(await seen(ana)).toEqual(["SHOP", "TOYS"]);
      await accept(ana, tokenIn((await web(beto, "POST", "/invites", [["access", "whole"]])).html));
      expect(await seen(ana)).toEqual(["SHOP", "MAIL", "TOYS"]);
      await accept(ana, tokenIn((await web(beto, "POST", "/invites", [["access", "whole"], ["role", "approves"]])).html));
      expect((await db.select().from(spaceRoles).where(eq(spaceRoles.userId, "ana"))).map((r) => r.role)).toEqual(["approves"]);
    });

    it("comes from who administers that product, who sees and cancels only those (RULARK-041 v1, RULARK-116 v1)", async () => {
      await join(ana, []);
      await include(ana, "SHOP", "administers");
      await inviteTo(beto, ["TOYS"], [], "toys@example.com");
      await inviteTo(beto, ["SHOP", "TOYS"], [], "both@example.com");
      await web(beto, "POST", "/invites", [["access", "whole"], ["email", "whole@example.com"]]);
      const { html } = await inviteTo(ana, ["SHOP"], [], "shop@example.com");
      expect(html).toContain("shop@example.com");
      expect(html).not.toMatch(/toys@example|both@example|whole@example|name="access"/);
      const invites = await db.select({ id: spaceInvites.id, email: spaceInvites.email }).from(spaceInvites);
      const cancel = (email: string) => web(ana, "POST", `/invites/${invites.find((i) => i.email === email)!.id}/cancel`);
      expect((await cancel("both@example.com")).status).toBe(403);
      expect((await cancel("whole@example.com")).status).toBe(403);
      expect((await cancel("shop@example.com")).status).toBe(200);
    });

    it("says what to correct when the form names both the whole space and products, or neither", async () => {
      expect(await web(beto, "POST", "/invites", [["access", "whole"], ["product", "SHOP"]])).toMatchObject({ status: 422, html: expect.stringMatching(/Choose one of the two\.[^]*value="SHOP" checked/) });
      expect(await inviteTo(beto, [])).toMatchObject({ status: 422, html: expect.stringContaining("the whole space, or at least one product") });
      expect(await db.select().from(spaceInvites)).toEqual([]);
    });

    it("stays open when its maker gets another role on the space, or stops administering it and not the product (RULARK-046 v2)", async () => {
      await join(ana, []);
      await include(ana, "SHOP", "administers");
      const token = tokenIn((await inviteTo(ana, ["SHOP"])).html);
      const roles = (next: Role[], shown: Role[]) => web(beto, "POST", "/members/ana/roles", [...shown.map((r): [string, string] => ["shown", r]), ...next.map((r): [string, string] => ["role", r])]);
      expect((await roles(["writes"], [])).status).toBe(303);
      expect((await roles(["administers"], ["writes"])).status).toBe(303);
      const whole = tokenIn((await web(ana, "POST", "/invites", [["access", "whole"]])).html);
      expect((await roles([], ["administers"])).status).toBe(303);
      expect((await accept(bruno, whole)).status).toBe(404);
      expect((await accept(bruno, token)).status).toBe(200);
    });

    it("stops working once who made it no longer administers the product", async () => {
      await join(ana, []);
      await include(ana, "SHOP", "administers");
      await include(ana, "TOYS", "administers");
      const [shop, toys] = [tokenIn((await inviteTo(ana, ["SHOP"])).html), tokenIn((await inviteTo(ana, ["TOYS"])).html)];
      await web(beto, "POST", "/members/ana/products/SHOP", [["was", "included"], ["shown", "administers"], ["included", "yes"]]);
      expect((await accept(bruno, shop)).status).toBe(404);
      expect((await accept(bruno, toys)).status).toBe(200);
      expect(await db.select().from(productMembers).where(eq(productMembers.userId, "bruno"))).toHaveLength(1);
    });
  });
});
