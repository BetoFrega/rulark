import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { connectRepository, registerProduct, restrictProduct } from "../src/core/products";
import { type Role, roles } from "../src/core/roles";
import { createRule } from "./core";
import { type Person, reachOf } from "../src/core/spaces";
import type { SpaceDb } from "../src/core/texts";
import { productMembers, productRoles, spaceMembers, spaceRoles, spaces, users } from "../src/db/schema";
import { products } from "../src/db/space-schema";
import { createWebApp, LOCAL_PERSON, type WebEnv } from "../src/web/routes";
import { newSpace, withTestDb } from "./db";
import { failOnLog } from "./mcp-client";

const origin = "https://rulark.acme.example";

// A block of its own: in the Workers runtime every test file shares one top level, and so its hooks.
describe("Settings", () => {
  let db: SpaceDb;
  let close: () => Promise<void>;
  // Beto administers Acme, which has Bookshop (SHOP) and Billing (BILL). Bruno Builds on Acme, Carla Writes only on
  // Bookshop, and Ana is a member without a role.
  const beto: Person = { login: "Beto", userId: "beto" };
  const bruno: Person = { login: "Bruno", userId: "bruno" };
  const carla: Person = { login: "Carla", userId: "carla" };
  const ana: Person = { login: "Ana", userId: "ana" };

  beforeEach(async () => {
    ({ db, close } = await withTestDb());
    await db.update(spaces).set({ name: "Acme" });
    for (const { login, userId } of [beto, bruno, carla, ana]) await db.insert(users).values({ id: userId!, name: login, email: `${userId}@example.com`, githubLogin: login });
    await join(beto, [...roles]);
    await join(bruno, ["builds"]);
    await join(ana, []);
    await join(carla, [], false);
    await registerProduct(db, { name: "Billing", prefix: "BILL" });
    await include(carla, "SHOP", "writes");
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
  // False on a Rulark without the GitHub App.
  let checksPullRequests = true;
  const web = async (person: Person, method: string, path: string, fields: [string, string][] = []) => {
    const app = new Hono<WebEnv>();
    app.use(async (c, next) => {
      c.set("person", person);
      await next();
    });
    app.route("/", createWebApp({ reachOf: (p) => reachOf(db, p, "web"), log: failOnLog, canSignOut: true, checksPullRequests }));
    const form = { method, headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() };
    const response = await app.fetch(new Request(origin + path, method === "GET" ? {} : form));
    return { status: response.status, html: (await response.text()).replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&"), location: response.headers.get("location") };
  };
  const page = async (person: Person, path: string) => (await web(person, "GET", path)).html;
  // The pages that the side navigation lists, in order.
  const listed = async (person: Person, path = "/settings/members") => {
    const nav = /<nav class="side"[^]*?<\/nav>/.exec(await page(person, path))![0];
    return [...nav.matchAll(/<a [^>]*>([^<]*)<\/a>/g)].map((m) => m[1]!);
  };
  // Who the page of a product lists, with the roles of each.
  const people = async (person: Person, prefix: string) => {
    const list = /<ul class="people">([^]*?)<\/section>/.exec(await page(person, `/settings/products/${prefix}`))![1]!;
    const rows = list.split(/<li><h3>/).slice(1);
    return Object.fromEntries(rows.map((row) => [row.slice(0, row.indexOf("</h3>")).replace(" (you)", ""), [...(/<ul class="roles">(.*?)<\/ul>/.exec(row)?.[1] ?? "").matchAll(/<li>(.*?)<\/li>/g)].map((m) => m[1]!.replace(' <span class="soft">', " ").replace("</span>", ""))]));
  };
  const forms = (html: string) => [...html.matchAll(/<form [^>]*method="post" action="([^"]*)"/g)].map((m) => m[1]!).filter((action) => action !== "/sign-out");

  describe("its pages (RULARK-109 v1)", () => {
    it("every page of a space links to Settings, which lists the members, the space and each product (RULARK-147 v1)", async () => {
      await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Refunds take 5 days." });
      for (const path of ["/", "/rules/SHOP-001", "/settings/members", "/settings/space", "/settings/products/SHOP", "/settings/new-product"]) {
        expect(await page(beto, path), path).toMatch(/<a [^>]*href="\/settings\?space=1"[^>]*>Settings<\/a>/);
      }
      expect(await listed(beto)).toEqual(["Rules", "Members and invites", "Space", "Billing", "Bookshop", "Register a product"]);
      expect((await web(beto, "GET", "/settings?space=1")).location).toBe("/settings/members?space=1");
      expect(await page(beto, "/settings/space")).toContain("<h1>Acme</h1>");
      expect(await page(beto, "/settings/products/SHOP")).toContain("<title>Bookshop · Settings · Rulark</title>");
    });

    it("leaves a restricted product out for who was not included in it", async () => {
      await restrictProduct(db, "BILL", true);
      expect(await listed(ana)).toEqual(["Rules", "Members and invites", "Space", "Bookshop"]);
      for (const path of ["/settings/members", "/settings/space", "/settings/products/SHOP"]) expect(await page(ana, path), path).not.toContain("Billing");
      expect(await web(ana, "GET", "/settings/products/BILL")).toMatchObject({ status: 404, html: expect.not.stringContaining("Billing") });
    });

    it("lets who has no role read every page, and offers no change that needs a role", async () => {
      await connectRepository(db, "SHOP", { repository: "acme/shop", by: "Beto" });
      for (const path of ["/settings/members", "/settings/space", "/settings/products/SHOP", "/settings/new-product"]) {
        const { status, html } = await web(ana, "GET", path);
        expect(status, path).toBe(200);
        // Leaving the space needs none.
        expect(forms(html), path).toEqual(path === "/settings/members" ? ["/members/leave"] : []);
      }
      expect(await listed(ana)).not.toContain("Register a product");
    });

    it("answers the old addresses of the products and the members with their pages (RULARK-146 v1)", async () => {
      expect((await web(beto, "GET", "/members?space=1&saved=ana")).location).toBe("/settings/members?space=1&saved=ana");
      expect((await web(beto, "GET", "/products")).location).toBe("/settings/products/BILL");
      expect((await web(beto, "GET", "/products?saved=SHOP")).location).toBe("/settings/products/SHOP?saved=SHOP");
    });

    it("answers a Rulark with no product with the form that registers one (RULARK-146 v1)", async () => {
      await db.delete(products);
      expect((await web(beto, "GET", "/products")).location).toBe("/settings/new-product");
    });
  });

  it("registers a product in the space of the page, and refuses a space the person is not in (RULARK-079 v1, RULARK-040 v1)", async () => {
    const { id } = await newSpace(db, "Globex", "gina");
    await db.insert(spaceMembers).values({ spaceId: id, userId: "beto" });
    await db.insert(spaceRoles).values({ spaceId: id, userId: "beto", role: "administers", givenBy: "Gina" });
    expect((await web(beto, "POST", "/products", [["space", String(id)], ["name", "Mail"], ["prefix", "MAIL"]])).status).toBe(303);
    expect(await listed(beto, `/settings/members?space=${id}`)).toEqual(["Rules", "Members and invites", "Space", "Mail", "Register a product"]);
    expect(await web(beto, "POST", "/products", [["space", "999"], ["name", "Maps"], ["prefix", "MAPS"]])).toMatchObject({ status: 422, html: expect.stringContaining("you are not a member of the space") });
  });

  it("counts the Rules of a product of another space with a link that lists them", async () => {
    const { id } = await newSpace(db, "Globex", "gina");
    await db.insert(spaceMembers).values({ spaceId: id, userId: "beto" });
    await db.insert(spaceRoles).values({ spaceId: id, userId: "beto", role: "administers", givenBy: "Gina" });
    await db.insert(spaceRoles).values({ spaceId: id, userId: "beto", role: "writes", givenBy: "Gina" });
    await web(beto, "POST", "/products", [["space", String(id)], ["name", "Mail"], ["prefix", "MAIL"]]);
    await reachOf(db, beto, "web").in(id)((space) => space.createRule({ product: "MAIL", area: "Inbox", sentence: "Mail is kept for a year." }));
    const link = /<a href="([^"]*)">1 Rule<\/a>/.exec(await page(beto, "/settings/products/MAIL"))![1]!;
    expect(await page(beto, link)).toContain("Mail is kept for a year.");
  });

  describe("the people of a product (RULARK-110 v1)", () => {
    it("lists who sees it, with each role and where it was given", async () => {
      await include(ana, "SHOP");
      expect(await people(beto, "SHOP")).toEqual({
        Ana: [],
        Beto: roles.map((role) => expect.stringMatching(new RegExp(`^${role}.*given on the space`, "i"))),
        Bruno: [expect.stringMatching(/^Builds.*given on the space/)],
        Carla: [expect.stringMatching(/^Writes.*given on the product/)],
      });
      expect(Object.keys(await people(beto, "BILL"))).toEqual(["Ana", "Beto", "Bruno"]);
    });

    it("leaves out who does not see a restricted product", async () => {
      await restrictProduct(db, "BILL", true);
      expect(Object.keys(await people(beto, "BILL"))).toEqual(["Beto"]);
    });

    it("says that nobody is listed where nobody signs in", async () => {
      await db.delete(spaceMembers);
      expect(await page(LOCAL_PERSON, "/settings/products/SHOP")).toContain("Nobody signs in to this Rulark");
    });
  });

  describe("changing a product on its page (RULARK-111 v1)", () => {
    it("shows the repository connected there", async () => {
      const sent = await web(beto, "POST", "/products/SHOP/repository", [["repository", "acme/shop"]]);
      expect(sent.location).toBe("/settings/products/SHOP?repository=SHOP");
      expect(await page(beto, sent.location!)).toMatch(/acme\/shop is connected to Bookshop\.[^]*connected by Beto/);
    });

    it("lists a person with the role given there, also one who did not see the product", async () => {
      await restrictProduct(db, "BILL", true);
      expect(await page(beto, "/settings/products/BILL")).toMatch(/<option value="carla">Carla<\/option>/);
      const sent = await web(beto, "POST", "/products/BILL/people", [["space", "1"], ["member", "carla"], ["role", "writes"]]);
      expect(sent.location).toBe("/settings/products/BILL?people=carla");
      expect(await page(beto, sent.location!)).toContain("The roles of Carla are saved.");
      expect((await people(beto, "BILL")).Carla).toEqual([expect.stringMatching(/^Writes.*given on the product/)]);
    });

    it("refuses to add a person who was not chosen", async () => {
      const refused = await web(beto, "POST", "/products/SHOP/people", [["space", "1"], ["member", ""], ["role", "writes"]]);
      expect(refused).toMatchObject({ status: 422, html: expect.stringContaining("This person is not a member of the space.") });
    });

    it("keeps Included ticked when someone else added the person first, so that saving again does not remove them", async () => {
      await restrictProduct(db, "BILL", true);
      await include(carla, "BILL");
      const refused = await web(beto, "POST", "/products/BILL/people", [["space", "1"], ["member", "carla"], ["role", "writes"]]);
      expect(refused).toMatchObject({ status: 422, html: expect.stringContaining("changed after you opened this page") });
      expect(refused.html).toMatch(/name="included" value="yes" checked/);
    });

    it("shows who does not administer it the repository and the people, with no control", async () => {
      await connectRepository(db, "SHOP", { repository: "acme/shop", by: "Beto" });
      const html = await page(bruno, "/settings/products/SHOP");
      expect(html).toContain("acme/shop");
      expect(Object.keys(await people(bruno, "SHOP"))).toContain("Carla");
      expect(forms(html)).toEqual([]);
    });

    it("lets who administers only that product change it", async () => {
      await db.delete(productRoles);
      await db.delete(productMembers);
      await include(carla, "SHOP", "administers");
      expect(forms(await page(carla, "/settings/products/SHOP"))).toEqual(expect.arrayContaining(["/products/SHOP", "/products/SHOP/repository", "/products/SHOP/restriction", "/members/bruno/products/SHOP"]));
      expect(await listed(carla)).toEqual(["Rules", "Members and invites", "Space", "Bookshop"]);
    });
  });

  describe("the pull request check (RULARK-204 v1, RULARK-212 v1)", () => {
    const save = (person: Person, olderVersion: string, noRule: string) => web(person, "POST", "/products/SHOP/check", [["olderVersion", olderVersion], ["noRule", noRule]]);

    it("shows what it does until someone chooses, and then the choice", async () => {
      await connectRepository(db, "SHOP", { repository: "acme/shop", by: "Beto" });
      expect(await page(bruno, "/settings/products/SHOP")).toMatch(/older than the newest approved one fails\.[^]*names no Rule passes\./);
      const sent = await save(beto, "pass", "fail");
      expect(sent.location).toBe("/settings/products/SHOP?check=SHOP");
      expect(await page(beto, sent.location!)).toMatch(/Within a minute[^]*passes with a warning\.[^]*names no Rule fails\./);
    });

    it("says next to the choice that failing reaches the other products of the repository", async () => {
      for (const prefix of ["SHOP", "BILL"]) await connectRepository(db, prefix, { repository: "acme/shop", by: "Beto" });
      expect(await page(beto, "/settings/products/SHOP")).toContain("every pull request of acme/shop, those of Billing included.");
    });

    it("lets only who administers the product choose", async () => {
      expect(forms(await page(bruno, "/settings/products/SHOP"))).toEqual([]);
      await expect(save(bruno, "pass", "fail")).resolves.toMatchObject({ status: 403 });
      expect(await page(beto, "/settings/products/SHOP")).toContain("names no Rule passes.");
    });

    it("changes nothing for a form that does not say both choices", async () => {
      expect(await web(beto, "POST", "/products/SHOP/check", [["olderVersion", "pass"]])).toMatchObject({ status: 422 });
      expect(await page(beto, "/settings/products/SHOP")).toContain("approved one fails.");
    });

    it("says nothing about a check on a Rulark that has none", async () => {
      checksPullRequests = false;
      expect(await page(beto, "/settings/products/SHOP")).not.toContain("Pull request check");
      checksPullRequests = true;
    });
  });

  describe("the GitHub autolink (RULARK-113 v1)", () => {
    it("shows the values to type, with the address of this Rulark, and the link to the settings of the repository", async () => {
      await registerProduct(db, { name: "JustWrite", prefix: "JW" });
      await connectRepository(db, "JW", { repository: "betofrega/justwrite", by: "Beto" });
      const html = await page(ana, "/settings/products/JW");
      expect(html).toMatch(/Numeric[^]*JW-[^]*https:\/\/rulark\.acme\.example\/rules\/JW-<num>/);
      expect(html).toContain('href="https://github.com/betofrega/justwrite/settings/key_links"');
    });

    it("shows none for a product with no repository", async () => {
      expect(await page(beto, "/settings/products/SHOP")).not.toMatch(/autolink|key_links/i);
    });
  });
});
