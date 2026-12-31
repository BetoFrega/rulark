import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SpaceDb } from "../src/core/texts";
import type pg from "pg";
import { createApp } from "../src/app";
import { listUntakenDeltas } from "../src/core/deltas";
import { changeProduct, connectRepository, listProducts, registerProduct } from "../src/core/products";
import { getRule, listAreas, listRules } from "../src/core/rules";
import { connect } from "./ci";
import { approvePending, connectInFirstSpace, spaceDb, withTestDb } from "./db";
import { connectMcp, failOnLog } from "./mcp-client";
import { createRule, moveRule } from "./core";

// A block of its own: in the Workers runtime every test file shares one top level, and so its hooks.
describe("products", () => {
  let db: SpaceDb;
  let close: () => Promise<void>;
  // A second connection, for calls at the same moment.
  let other: pg.Client;

  beforeEach(async () => {
    ({ db, close } = await withTestDb());
    other = await connectInFirstSpace();
  });
  afterEach(async () => {
    await other.end();
    await close();
  });

  const mail = { name: "Mail", prefix: "MAIL" };
  const newRule = (product: string, sentence: string, area = "Checkout") => createRule(db, { product, area, sentence });
  const approved = async (product: string, sentence: string) => approvePending(db, (await newRule(product, sentence)).id);

  const page = async (path: string) => (await createApp({ db, log: failOnLog }).fetch(new Request(`http://rulark.test${path}`))).text();
  const submit = (path: string, fields: Record<string, string>) =>
    createApp({ db, log: failOnLog }).fetch(
      new Request(`http://rulark.test${path}`, { method: "POST", headers: { origin: "http://rulark.test", "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString(), redirect: "manual" }),
    );
  // The ids the list shows, in order.
  const listed = (html: string) => [...html.matchAll(/<a class="row" href="\/rules\/([A-Z]+-\d+)/g)].map((m) => m[1]);
  const headings = (html: string) => [...html.matchAll(/<h3>(.*?)<\/h3>/g)].map((m) => m[1]);

  describe("registering", () => {
    it("on the web makes a product that Rules can be created in (RULARK-079 v1)", async () => {
      const response = await submit("/products", { name: " Mail ", prefix: "mail" });
      expect([response.status, response.headers.get("location")]).toEqual([303, "/settings/products/MAIL?saved=MAIL"]);
      expect(await page("/settings/products/MAIL?saved=MAIL")).toContain("Mail is saved, with the prefix MAIL.");
      expect((await newRule("MAIL", "Mail goes out.")).id).toBe("MAIL-001");
    });

    it("through an agent shows on the web too (RULARK-079 v1)", async () => {
      const agent = await connectMcp({ db, log: failOnLog });
      expect((await agent.callTool({ name: "register_product", arguments: mail })).structuredContent).toEqual(mail);
      expect((await agent.callTool({ name: "list_products", arguments: {} })).structuredContent).toEqual({ products: [{ name: "Bookshop", prefix: "SHOP", restricted: false, withdrawUntil: "merged", repository: null }, { ...mail, restricted: false, withdrawUntil: "merged", repository: null }] });
      expect(await page("/settings/products/MAIL")).toContain("<h1>Mail</h1>");
    });

    it("refuses a prefix another product has, in any case, or once had (RULARK-080 v1)", async () => {
      for (const prefix of ["SHOP", "shop"]) await expect(registerProduct(db, { name: "Other", prefix })).rejects.toThrow("Bookshop has the prefix SHOP. Choose another one.");
      await changeProduct(db, "SHOP", { prefix: "BOOK" });
      await expect(registerProduct(db, { name: "Other", prefix: "SHOP" })).rejects.toThrow("Bookshop once had the prefix SHOP.");
      await registerProduct(db, mail);
      await expect(changeProduct(db, "MAIL", { prefix: "SHOP" })).rejects.toThrow("Bookshop once had the prefix SHOP.");
      expect(await changeProduct(db, "BOOK", { prefix: "SHOP" })).toEqual({ name: "Bookshop", prefix: "SHOP" });
    });

    it("gives one product and one refusal to two people who use the same prefix at once (RULARK-080 v1)", async () => {
      const results = await Promise.allSettled([registerProduct(db, mail), registerProduct(spaceDb(other), { name: "Letters", prefix: "MAIL" })]);
      expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
      expect(results.find((r) => r.status === "rejected")!.reason).toMatchObject({ field: "prefix", message: expect.stringContaining("has the prefix MAIL") });
      expect(await listProducts(db)).toHaveLength(2);
    });

    it.each([
      ["name", " ", "MAIL"],
      ["prefix", "Mail", "M"],
      ["prefix", "Mail", "MAIL2"],
      ["prefix", "Mail", "ABCDEFGHIJK"],
    ])("shows a refused %s next to its field, with what the person typed", async (field, name, prefix) => {
      const response = await submit("/products", { name, prefix });
      expect(response.status).toBe(422);
      const html = await response.text();
      expect(html).toMatch(new RegExp(`<input id="new-${field}"[^>]*aria-describedby="new-${field}-error`));
      expect(html).toContain(`id="new-${field}-error"`);
      expect(html).toContain(`name="prefix" value="${prefix}"`);
      expect(await listProducts(db)).toHaveLength(1);
    });
  });

  describe("changing", () => {
    it("corrects the prefix before the first Rule (RULARK-081 v1)", async () => {
      await registerProduct(db, { name: "Mail", prefix: "MIAL" });
      expect((await submit("/products/MIAL", { name: "Mail", prefix: "MAIL" })).status).toBe(303);
      expect((await newRule("MAIL", "Mail goes out.")).id).toBe("MAIL-001");
      expect((await submit("/products/NONE", { name: "Mail", prefix: "MAIL" })).status).toBe(404);
    });

    it("refuses another prefix once the product has a Rule, even an archived one, and still renames it (RULARK-081 v1)", async () => {
      const { id } = await newRule("SHOP", "Refunds take 5 days.");
      await moveRule(db, id, "archive", { by: "Beto", reason: "Not wanted" });
      const response = await submit("/products/SHOP", { name: "Bookshop", prefix: "BOOK" });
      expect(response.status).toBe(422);
      expect(await response.text()).toMatch(/<p class="error" role="status" tabindex="-1" autofocus[^>]*>.*Bookshop already has Rules/);
      const agent = await connectMcp({ db, log: failOnLog });
      expect(await agent.callTool({ name: "change_product", arguments: { product: "SHOP", prefix: "BOOK" } })).toMatchObject({ isError: true });
      expect((await submit("/products/SHOP", { name: "Books" })).status).toBe(303);
      expect((await getRule(db, id)).product).toEqual({ name: "Books", prefix: "SHOP" });
    });
  });

  describe("connecting a repository (RULARK-085 v1)", () => {
    const names = async () => (await listProducts(db)).map((p) => [p.prefix, p.repository?.name]);

    it("on the web shows it on the page and over MCP, with who did it", async () => {
      const response = await submit("/products/SHOP/repository", { repository: " https://github.com/acme/shop.git " });
      expect([response.status, response.headers.get("location")]).toEqual([303, "/settings/products/SHOP?repository=SHOP"]);
      const html = await page("/settings/products/SHOP?repository=SHOP");
      expect(html).toContain("acme/shop is connected to Bookshop.");
      expect(html).toMatch(/<a href="https:\/\/github\.com\/acme\/shop">acme\/shop<\/a>, connected by local user/);
      const agent = await connectMcp({ db, log: failOnLog });
      expect((await agent.callTool({ name: "list_products", arguments: {} })).structuredContent).toMatchObject({ products: [{ prefix: "SHOP", repository: { name: "acme/shop", connectedBy: "local user" } }] });
    });

    it("through an agent connects, replaces and disconnects, and the page shows it", async () => {
      const agent = await connectMcp({ db, log: failOnLog });
      for (const repository of ["acme/shop", "acme/books"]) {
        expect((await agent.callTool({ name: "connect_repository", arguments: { product: "SHOP", repository } })).structuredContent).toMatchObject({ prefix: "SHOP", repository: { name: repository } });
      }
      expect(await page("/settings/products/SHOP")).toContain("acme/books");
      expect((await agent.callTool({ name: "disconnect_repository", arguments: { product: "SHOP" } })).structuredContent).toEqual({ name: "Bookshop", prefix: "SHOP", restricted: false, withdrawUntil: "merged", repository: null });
      expect(await page("/settings/products/SHOP")).toContain("No repository");
    });

    it("on the web can be undone", async () => {
      await connect(db);
      expect((await submit("/products/SHOP/repository/disconnect", {})).headers.get("location")).toBe("/settings/products/SHOP?repository=SHOP");
      expect(await names()).toEqual([["SHOP", undefined]]);
      expect(await page("/settings/products/SHOP?repository=SHOP")).toContain("Bookshop has no repository now.");
    });

    it("on the web refuses text that is no owner/name, and shows why next to the field", async () => {
      const response = await submit("/products/SHOP/repository", { repository: "shop" });
      expect(response.status).toBe(422);
      const html = await response.text();
      expect(html).toMatch(/<input id="SHOP-repository"[^>]*value="shop"[^>]*aria-describedby="SHOP-repository-error/);
      expect(html).toContain("Write the repository as owner/name");
      expect(await names()).toEqual([["SHOP", undefined]]);
    });

    it("lets two products have the same one, and both show it (RULARK-099 v1)", async () => {
      await registerProduct(db, mail);
      await connect(db);
      expect((await submit("/products/MAIL/repository", { repository: "acme/shop" })).status).toBe(303);
      expect(await names()).toEqual([["SHOP", "acme/shop"], ["MAIL", "acme/shop"]]);
      for (const prefix of ["SHOP", "MAIL"]) expect(await page(`/settings/products/${prefix}`)).toMatch(/>acme\/shop<\/a>, connected by/);
    });

    it("refuses text that is no owner/name, and an unknown product", async () => {
      for (const repository of ["", "shop", "https://gitlab.com/acme/shop", "acme/shop/pulls"]) {
        await expect(connectRepository(db, "SHOP", { repository, by: "Beto" })).rejects.toThrow("Write the repository as owner/name");
      }
      expect((await submit("/products/NONE/repository", { repository: "acme/shop" })).status).toBe(404);
      expect((await submit("/products/NONE/repository/disconnect", {})).status).toBe(404);
    });
  });

  describe("the id of a Rule (RULARK-082 v1)", () => {
    it("has the prefix of its product and counts from 001 in each one", async () => {
      await registerProduct(db, mail);
      const ids: string[] = [];
      for (const [product, sentence] of [["SHOP", "One."], ["SHOP", "Two."], ["MAIL", "One."], ["SHOP", "Three."], ["MAIL", "Two."]]) ids.push((await newRule(product!, sentence!)).id);
      expect(ids).toEqual(["SHOP-001", "SHOP-002", "MAIL-001", "SHOP-003", "MAIL-002"]);
      expect((await getRule(db, "mail-1")).product).toEqual(mail);
    });

    it("differs for two Rules created at once", async () => {
      const [a, b] = await Promise.all([newRule("SHOP", "One."), createRule(spaceDb(other), { product: "SHOP", area: "Mail", sentence: "Two." })]);
      expect([a.id, b.id].sort()).toEqual(["SHOP-001", "SHOP-002"]);
    });
  });

  describe("over MCP (RULARK-084 v1)", () => {
    const calls = [
      ["create_rule", { area: "Checkout", sentence: "Three." }],
      ["list_rules", {}],
      ["list_areas", {}],
      ["list_deltas", {}],
      ["list_open_questions", {}],
    ] as const;

    it("creating and listing without a product, or with an unknown one, is refused with the products to choose from", async () => {
      await registerProduct(db, mail);
      const agent = await connectMcp({ db, log: failOnLog });
      for (const [name, args] of calls) {
        const text = "The products are: Bookshop (SHOP), Mail (MAIL).";
        expect(await agent.callTool({ name, arguments: args })).toMatchObject({ isError: true, content: [{ text: `Say which product, by its prefix. ${text}` }] });
        expect(await agent.callTool({ name, arguments: { ...args, product: "NONE" } })).toMatchObject({ isError: true, content: [{ text: `No product has the prefix NONE. ${text}` }] });
      }
      expect(await listRules(db, { product: "SHOP" })).toEqual([]);
    });

    it("lists only what is in the product, and reads any Rule by its id alone", async () => {
      await registerProduct(db, mail);
      const shop = await approved("SHOP", "One.");
      await approvePending(db, (await newRule("MAIL", "One.", "Sending")).id);
      expect((await listUntakenDeltas(db, "shop")).map((d) => d.ruleId)).toEqual([shop.id]);
      expect((await listRules(db, { product: "MAIL" })).map((r) => r.id)).toEqual(["MAIL-001"]);
      expect(await listAreas(db, "MAIL")).toEqual(["Sending"]);
      const agent = await connectMcp({ db, log: failOnLog });
      expect((await agent.callTool({ name: "get_rule", arguments: { id: "MAIL-001" } })).structuredContent).toMatchObject({ id: "MAIL-001", product: mail });
    });
  });

  it("does not return a Rule of another product for a repeated idempotency key", async () => {
    await registerProduct(db, mail);
    const input = { area: "Checkout", sentence: "One.", idempotencyKey: "k" };
    await createRule(db, { ...input, product: "SHOP" });
    await expect(createRule(db, { ...input, product: "MAIL" })).rejects.toThrow("already created SHOP-001, in another product");
  });

  describe("in the Rule list (RULARK-083 v2)", () => {
    beforeEach(async () => {
      await registerProduct(db, mail);
      for (const product of ["MAIL", "SHOP"]) for (const sentence of ["One.", "Two."]) await newRule(product, sentence);
    });

    it("show together, with the Areas of the same name apart", async () => {
      const html = await page("/?all=MAIL");
      expect(listed(html)).toEqual(["SHOP-001", "SHOP-002", "MAIL-001", "MAIL-002"]);
      expect(headings(html)).toEqual(["Bookshop · Checkout", "Mail · Checkout"]);
    });

    it("show the prefix too when two products have the same name", async () => {
      await changeProduct(db, "MAIL", { name: "Bookshop" });
      const html = await page("/?all=MAIL");
      expect(headings(html)).toEqual(["Bookshop (MAIL) · Checkout", "Bookshop (SHOP) · Checkout"]);
      expect(html).toMatch(/href="\/\?product=MAIL"[^>]*><span>Bookshop \(MAIL\)</);
      await registerProduct(db, { name: "Bookshop", prefix: "BOOK" });
      expect(await page("/?product=BOOK")).toContain("No Rule in Bookshop (BOOK)");
      const products = await page("/settings/products/BOOK");
      expect(products).toContain('aria-label="Change name and prefix of Bookshop (BOOK)"');
      expect(products).toContain('aria-label="Save: Bookshop (BOOK)"');
    });

    it("show one product, that of the Rule opened, and say how many wait in the others (RULARK-083 v2, RULARK-213 v1)", async () => {
      expect(listed(await page("/"))).toEqual(["SHOP-001", "SHOP-002"]);
      // An address left over from another product follows the Rule.
      for (const path of ["/rules/MAIL-001", "/rules/MAIL-001?product=SHOP"]) {
        const html = await page(path);
        expect(listed(html)).toEqual(["MAIL-001", "MAIL-002"]);
        expect(html).toContain('<a href="/?all=SHOP">2 waiting in other products</a>');
      }
      const all = await page("/rules/MAIL-001?all=MAIL");
      expect(listed(all)).toEqual(["SHOP-001", "SHOP-002", "MAIL-001", "MAIL-002"]);
      expect(all).not.toContain("waiting in other products");
    });

    it("say what a search finds in the others, and keep the search on the way there (RULARK-215 v1)", async () => {
      const html = await page("/?product=MAIL&q=SHOP-001");
      expect(listed(html)).toEqual([]);
      expect(html).toContain('<a href="/?q=SHOP-001&amp;all=SHOP">1 found in other products</a>');
      expect(listed(await page("/?q=SHOP-001&all=SHOP"))).toEqual(["SHOP-001"]);
    });

    it("can be filtered to one, by an address that keeps working", async () => {
      expect(await page("/")).toContain('href="/?product=MAIL"');
      const html = await page("/?product=MAIL");
      expect(listed(html)).toEqual(["MAIL-001", "MAIL-002"]);
      expect(headings(html)).toEqual(["Checkout"]);
      expect(listed(await page("/?product=MAIL&q=two"))).toEqual(["MAIL-002"]);
    });

    it("stay filtered after an approval, which opens the next Rule of the same product", async () => {
      const html = await page("/rules/MAIL-002?product=MAIL");
      const reviewed = /name="reviewed" value="([^"]*)"/.exec(html)![1]!.replaceAll("&quot;", '"');
      expect(html).toContain('name="product" value="MAIL"');
      expect((await submit("/rules/MAIL-002/approve", { reviewed, product: "MAIL" })).headers.get("location")).toBe("/rules/MAIL-001?product=MAIL&result=approved&about=MAIL-002");
    });

    it("do not count an Area of the same name in another product as the Area of the open Rule (RULARK-295)", async () => {
      await newRule("SHOP", "Three.", "Returns");
      // SHOP-002 is the last of its Area, with SHOP-001 above it: the Checkout of Mail comes after both.
      const next = async (path: string) => /<a class="button next" href="([^"]*)"/.exec(await page(path))?.[1];
      expect(await next("/rules/SHOP-002?all=MAIL")).toBe("/rules/SHOP-001?all=MAIL");
      expect(await next("/rules/SHOP-003?all=MAIL")).toBe("/rules/MAIL-001?all=MAIL");
    });

    it("say which product has no Rule, and offer to show all", async () => {
      await registerProduct(db, { name: "Maps", prefix: "MAPS" });
      expect(await page("/?product=MAPS")).toMatch(/No Rule in Maps\.\s*<a href="\/\?all=SHOP">Show all Rules<\/a>/);
    });
  });

  it("offers no filter with a single product", async () => {
    await newRule("SHOP", "One.");
    const html = await page("/rules/SHOP-001");
    expect(html).not.toContain("product=");
    expect(headings(html)).toEqual(["Checkout"]);
  });
});
