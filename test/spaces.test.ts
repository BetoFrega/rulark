import type { Client } from "@modelcontextprotocol/client";
import { eq, ne, sql } from "drizzle-orm";
import { Hono } from "hono";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SpaceDb, SpaceTx } from "../src/core/texts";
import { clientConfig } from "#test-env";
import { acceptEvidence, changeProduct, connectRepository, disconnectRepository, listProducts, registerProduct, restrictProduct } from "../src/core/products";
import { getRule, listRuleRecords, type Tx } from "../src/core/rules";
import { listInvites, makeInvite } from "../src/core/invites";
import { roles } from "../src/core/roles";
import type { Person } from "../src/core/reach";
import { inSpace, reachOf } from "../src/core/spaces";
import { createDb } from "../src/db/client";
import { products } from "../src/db/space-schema";
import { productMembers, productRoles, spaceInvites, spaceMembers, spaceRoles, users } from "../src/db/schema";
import { createWebApp, type WebEnv } from "../src/web/routes";
import { mail, merged, post, report, send, shop, token } from "./ci";
import { approvePending, inReadableSpace, newSpace, withTestDb } from "./db";
import { connectAs, failOnLog } from "./mcp-client";
import { askQuestion, createRule } from "./core";

const origin = "http://rulark.test";

// A block of its own: in the Workers runtime every test file shares one top level, and so its hooks.
describe("spaces", () => {
  let db: SpaceDb;
  let close: () => Promise<void>;
  // Beto is in the first space, which has Bookshop with the Rules SHOP-001, approved, and SHOP-002, pending with a question.
  const beto: Person = { login: "Beto", userId: "beto" };
  // Ana is only in Globex, which has Mail with MAIL-001.
  let ana: Person;
  let globex: number;
  // An open invite to the first space.
  let invite: number;

  beforeEach(async () => {
    ({ db, close } = await withTestDb());
    await db.insert(users).values({ id: "beto", name: "Beto", email: "beto@example.com" });
    await db.insert(spaceMembers).values({ spaceId: 1, userId: "beto" });
    await db.insert(spaceRoles).values(roles.map((role) => ({ spaceId: 1, userId: "beto", role })));
    await approvePending(db, (await createRule(db, { product: "SHOP", area: "Checkout", sentence: "A secret of Acme." })).id);
    const { id } = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Another secret of Acme." });
    await askQuestion(db, id, { version: 1, by: "Beto", reason: "Is it?" });
    await connectRepository(db, "SHOP", { repository: shop.name, by: "Beto" });

    await makeInvite(db, 1, { roles: ["builds"], products: null, email: "invited@acme.example", by: "beto" });
    invite = (await listInvites(db, 1))[0]!.id;

    ({ id: globex, person: ana } = await newSpace(db, "Globex", "ana"));
    await inReadableSpace(db, globex, async (tx) => {
      await registerProduct(tx, { name: "Mail", prefix: "MAIL" });
      await createRule(tx, { product: "MAIL", area: "Sending", sentence: "Mail goes out." });
    });
  });
  afterEach(() => close());

  const webApp = () => createWebApp({ reachOf: (person) => reachOf(db, person, "web"), log: failOnLog, canSignOut: true, sendEmail: async () => {} });
  const web = async (person: Person, method: string, path: string, fields: Record<string, string> = {}) => {
    const app = new Hono<WebEnv>();
    app.use(async (c, next) => {
      c.set("person", person);
      await next();
    });
    app.route("/", webApp());
    const form = { method, headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() };
    const response = await app.fetch(new Request(origin + path, method === "GET" ? {} : form));
    return `${response.status} ${response.headers.get("location")}\n${await response.text()}`;
  };

  const call = async (agent: Client, name: string, args: Record<string, unknown>) => JSON.stringify(await agent.callTool({ name, arguments: args }));

  // Two more people of the first space, who do not see Bookshop: Carla is only in its product Toys, where she can do everything, and
  // Davi is in the whole space, where Bookshop is restricted and he was not included.
  const carla: Person = { login: "Carla", userId: "carla" };
  const davi: Person = { login: "Davi", userId: "davi" };
  const enter = async ({ userId }: Person) => {
    const [toys] = await db.select({ id: products.id }).from(products).where(eq(products.prefix, "TOYS"));
    const own = { spaceId: 1, userId: userId! };
    await db.insert(spaceMembers).values({ ...own, whole: userId === "davi" }).onConflictDoNothing();
    if (userId === "davi") return void (await db.insert(spaceRoles).values((["writes", "approves", "builds"] as const).map((role) => ({ ...own, role }))).onConflictDoNothing());
    await db.insert(productMembers).values({ ...own, productId: toys!.id }).onConflictDoNothing();
    await db.insert(productRoles).values(roles.map((role) => ({ ...own, productId: toys!.id, role, givenBy: "Beto" }))).onConflictDoNothing();
  };
  const addToys = async () => {
    await registerProduct(db, { name: "Toys", prefix: "TOYS" });
    await createRule(db, { product: "TOYS", area: "Play", sentence: "Toys are safe." });
    await restrictProduct(db, "SHOP", true);
    for (const { login, userId } of [carla, davi]) await db.insert(users).values({ id: userId!, name: login, email: `${userId}@example.com`, githubLogin: login });
  };

  // Everything the first space keeps.
  const kept = async () => JSON.stringify([await listRuleRecords(db), await listProducts(db), await db.select().from(spaceRoles).where(eq(spaceRoles.userId, "beto")).orderBy(spaceRoles.spaceId, spaceRoles.role), await listInvites(db, 1)]);
  // The old addresses, which answer with a page of Settings.
  const redirects: Record<string, RegExp> = { "/settings": /^302 \/settings\/members\n/, "/members": /^302 \/settings\/members\n/, "/products": /^302 \/settings\/products\/SHOP\n/ };
  // The same answer for a Rule or product that is in the other space and for one that nobody has.
  const sameName = (answer: string) => answer.replaceAll("NOBODY", "SHOP");

  describe.each([
    { who: "a person outside the space", person: () => ana, before: async () => {}, rule: "RULARK-028 v1" },
    { who: "a person who is only in another product", person: () => carla, before: addToys, rule: "RULARK-042 v1" },
    { who: "a member of the whole space left out of a restricted product", person: () => davi, before: addToys, rule: "RULARK-042 v1, RULARK-061 v2" },
  ])("for $who", ({ person, before: prepare, rule }) => {
    // Some of the requests take the person out of the space.
    const reenter = async () => void (person() !== ana && (await enter(person())));
    beforeEach(async () => {
      await prepare();
      await reenter();
    });

    it(`every web route answers as if it did not exist, and changes nothing in it (${rule}) (fitness function)`, async () => {
      // Every route, including any added later. A new parameter or a form with a new field has to be named here.
      const routes = [...new Set(webApp().routes.filter((r) => r.method !== "ALL").map((r) => `${r.method} ${r.path}`))];
      expect(routes.length).toBeGreaterThan(10);
      for (const route of routes) {
        const [method, path] = route.split(" ") as [string, string];
        const send = async (by: Person, prefix: string) => {
          await reenter();
          const member = person() !== ana || prefix === "SHOP" ? "beto" : "nobody";
          const filled = path.replace(":id", `${prefix}-001`).replace(":product", prefix).replace(":member", member).replace(":space{[0-9]{1,9}}", person() !== ana || prefix === "SHOP" ? "1" : "999").replace(":invite{[0-9]{1,9}}", prefix === "SHOP" ? String(invite) : "0").replace("?", "");
          if (filled.includes(":")) throw new Error(`Say what to send in the new parameter of ${route}.`);
          const answer = await web(by, method, filled, { id: `${prefix}-001`, target: "1", text: "Why", name: "Books", repository: "acme/books", priority: "high", reviewed: "{}", restricted: "yes", until: "always", access: "whole", space: person() !== ana || prefix === "SHOP" ? "1" : "999" });
          // What a new invite differs in from the one of the other request.
          await db.delete(spaceInvites).where(ne(spaceInvites.invitedBy, "beto"));
          await reenter();
          return answer.replace(/created=\d+|token=\w+|invites\/\d+|made on [\d: -]+|<time.*?<\/time>/g, "");
        };
        const before = await kept();
        const answer = await send(person(), "SHOP");
        expect({ route, answer }).toEqual({ route, answer: sameName(await send(person(), "NOBODY")) });
        expect(await kept()).toBe(before);
        expect(answer).not.toMatch(/secret|Bookshop|acme\/shop|invited@acme/i);
        if (person() === ana) expect(answer).not.toMatch(/roles of Beto|<h2>Beto/);
        // The same request reaches the Rule or the product of a member, so the comparison above can fail.
        if (/:(id|product)|archive/.test(path) || (path.includes(":") && person() === ana)) expect({ route, answer: await send(beto, "SHOP") }).not.toEqual({ route, answer: sameName(await send(beto, "NOBODY")) });
        else if (method === "GET" && path !== "/join" && path !== "/delete-space" && path !== "/spaces/new" && path !== "/preferences") expect(await send(beto, "SHOP")).toMatch(path === "/settings/members" ? /Change roles of Beto/ : redirects[path] ?? /secret|Bookshop/);
      }
    });

    it(`the list narrowed to a product of a space answers as for a product nobody has (${rule})`, async () => {
      expect(await web(person(), "GET", "/?product=SHOP&area=Checkout")).toBe(sameName(await web(person(), "GET", "/?product=NOBODY&area=Checkout")));
    });

    it(`every MCP tool answers as if it did not exist, and changes nothing in it (${rule}) (fitness function)`, async () => {
      const agent = await connectAs(db, person());
      const member = await connectAs(db, beto);
      // What to send to each tool. A tool added later has to join.
      const byRule = (args: Record<string, unknown> = {}) => (prefix: string) => ({ id: `${prefix}-001`, ...args });
      const byProduct = (args: Record<string, unknown> = {}) => (prefix: string) => ({ product: prefix, ...args });
      const tools: Record<string, (prefix: string) => Record<string, unknown>> = {
        list_products: () => ({}),
        register_product: () => ({ name: "Books", prefix: "SHOP" }),
        change_product: byProduct({ name: "Books" }),
        connect_repository: byProduct({ repository: "acme/books" }),
        disconnect_repository: byProduct(),
        create_rule: byProduct({ area: "Checkout", sentence: "New." }),
        change_rule: byRule({ sentence: "New.", changeReason: "Why" }),
        withdraw_pending_change: byRule({ reason: "Why" }),
        question_version: byRule({ version: 1, reason: "Why" }),
        answer_question: byRule({ question: 1, answer: "So" }),
        set_priority: byRule({ priority: "high" }),
        set_refinement: byRule({ marked: true }),
        put_in_icebox: byRule({ reason: "Why" }),
        take_out_of_icebox: byRule({ reason: "Why" }),
        archive_rule: byRule({ reason: "Why" }),
        unarchive_rule: byRule({ reason: "Why" }),
        archive_rules: (prefix) => ({ ids: [`${prefix}-001`], reason: "Why" }),
        list_deltas: byProduct(),
        take_delta: byRule({ version: 1 }),
        record_pull_request: byRule({ version: 1, pullRequest: "https://github.com/acme/shop/pull/1" }),
        release_delta: byRule({ version: 1, reason: "Why" }),
        get_rule: byRule(),
        link_rules: (prefix) => ({ ids: [`${prefix}-001`] }),
        list_areas: byProduct(),
        get_repository_setup: (prefix) => ({ products: [prefix] }),
        list_open_questions: byProduct(),
        list_rules: byProduct(),
      };
      expect((await agent.listTools()).tools.map((t) => t.name).sort()).toEqual(Object.keys(tools).sort());

      const before = await kept();
      for (const [name, args] of Object.entries(tools)) {
        const answer = await call(agent, name, args("SHOP"));
        expect({ name, answer }).toEqual({ name, answer: sameName(await call(agent, name, args("NOBODY"))) });
        expect(answer).not.toMatch(/secret|Bookshop|acme\/shop/i);
      }
      expect(await kept()).toBe(before);
      // The same calls reach the product of a member, so the comparison above can fail.
      for (const [name, args] of Object.entries(tools)) {
        if (name === "list_products") expect(await call(member, name, args("SHOP"))).toMatch(/secret|Bookshop/);
        else if (name !== "register_product") expect({ name, answer: await call(member, name, args("SHOP")) }).not.toEqual({ name, answer: sameName(await call(member, name, args("NOBODY"))) });
      }
    });

  });

  describe("for a person outside a space", () => {
    it("the web and the agent refuse a prefix of another space without saying whose it is", async () => {
      const refusal = "The prefix SHOP is taken. Choose another one.";
      expect(await web(ana, "POST", "/products", { name: "Shoes", prefix: "SHOP" })).toContain(refusal);
      await inReadableSpace(db, globex, (tx) => registerProduct(tx, { name: "Shoes", prefix: "SHOES" }));
      expect(await call(await connectAs(db, ana), "change_product", { product: "SHOES", prefix: "SHOP" })).toContain(refusal);
    });
  });

  it("a person in two spaces reaches the Rules of both by their ids (RULARK-028 v1)", async () => {
    await db.insert(spaceMembers).values({ spaceId: globex, userId: "beto" });
    expect(await web(beto, "GET", "/rules/MAIL-001")).toContain("Mail goes out.");
    expect(await web(beto, "GET", "/rules/SHOP-001")).toContain("A secret of Acme.");
    expect(await web(beto, "GET", "/rules/SHOP-001")).not.toContain("Mail goes out.");
    // The link of a product's list, as of an Area, opens the space that has the product.
    for (const prefix of ["MAIL", "SHOP"]) expect(await web(beto, "GET", `/?product=${prefix}`)).toContain(`${prefix}-001`);
  });

  it("a link of chosen Rules opens their space though its first id is not of it, and no link spans two (RULARK-309 v1, RULARK-310 v1)", async () => {
    await db.insert(spaceMembers).values({ spaceId: globex, userId: "beto" });
    const opened = await web(beto, "GET", "/?rules=NOPE-001,MAIL-001");
    expect(opened).toContain("Mail goes out.");
    expect(opened).toContain("1 chosen Rule is not shown.");
    expect(await call(await connectAs(db, beto), "link_rules", { ids: ["SHOP-001", "MAIL-001"] })).toContain("These Rules are in different spaces");
  });

  it("every product of a list is every product of the space that list is in (RULARK-083 v2)", async () => {
    await db.insert(spaceMembers).values({ spaceId: globex, userId: "beto" });
    await inReadableSpace(db, globex, async (tx) => {
      await registerProduct(tx, { name: "Maps", prefix: "MAPS" });
      await createRule(tx, { product: "MAPS", area: "Roads", sentence: "Roads are drawn." });
    });
    const link = /href="(\/\?all=[A-Z]+)">1 waiting in other products/.exec(await web(beto, "GET", "/rules/MAIL-001"))![1]!;
    const all = await web(beto, "GET", link);
    for (const id of ["MAIL-001", "MAPS-001"]) expect(all).toContain(id);
    expect(all).not.toContain("SHOP-001");
  });

  it("the CI of a repository marks the Rules of its product, in whichever space that is", async () => {
    await inReadableSpace(db, globex, async (tx) => {
      await connectRepository(tx, "MAIL", { repository: mail.name, by: "Ana" });
      await approvePending(tx, "MAIL-001");
    });
    expect(await send(db, { pullRequests: [merged(1, "Implements MAIL-001 v1")] }, { repository: mail, product: "MAIL" })).toEqual([]);
    expect((await inReadableSpace(db, globex, (tx) => getRule(tx, "MAIL-001"))).marks.merged).not.toBeNull();
  });

  describe("a repository connects in one space once its CI reached it (RULARK-053 v2)", () => {
    const refusal = "This repository is connected in another space. It has to be disconnected there first.";
    const inGlobex = (name: string) => inReadableSpace(db, globex, (tx) => connectRepository(tx, "MAIL", { repository: name, by: "Ana" }));
    const globexHas = async () => (await inReadableSpace(db, globex, (tx) => listProducts(tx))).find((p) => p.prefix === "MAIL")!.repository?.name;

    it("removes the name another space only typed once a run reaches a space (RULARK-143 v1)", async () => {
      await inGlobex("Acme/SHOP");
      await send(db, {});
      expect(await globexHas()).toBeUndefined();
    });

    it("then refuses the second space, in any letter case, without naming the first", async () => {
      await send(db, {});
      await expect(inGlobex("Acme/SHOP")).rejects.toThrow(refusal);
      expect(await web(ana, "POST", "/products/MAIL/repository", { repository: shop.name })).toContain(refusal);
      expect(await call(await connectAs(db, ana), "connect_repository", { product: "MAIL", repository: shop.name })).toContain(refusal);
    });

    it("takes it once the first space disconnects it, or connects another one", async () => {
      await send(db, {});
      await connectRepository(db, "SHOP", { repository: "acme/other", by: "Beto" });
      await inGlobex(shop.name);
      await disconnectRepository(db, "SHOP");
      await inGlobex("acme/other");
    });

    // The second product is connected before the run in one case, and after it in the other.
    it.each(["before", "after"])("keeps it in the space while a second product has it, connected %s the run", async (when) => {
      await registerProduct(db, { name: "Gifts", prefix: "GIFT" });
      const second = () => connectRepository(db, "GIFT", { repository: shop.name, by: "Beto" });
      if (when === "before") await second();
      await send(db, {});
      if (when === "after") await second();
      await disconnectRepository(db, "SHOP");
      await expect(inGlobex(shop.name)).rejects.toThrow(refusal);
    });

    it("knows the repository by its new name once it sends from it", async () => {
      await send(db, {});
      await send(db, {}, { repository: { id: shop.id, name: "acme/books" } });
      await expect(inGlobex("acme/books")).rejects.toThrow(refusal);
    });

    it("knows it by GitHub's id when a second space connects a name it has not sent from yet", async () => {
      await send(db, {});
      const renamed = { id: shop.id, name: "acme/books" };
      await inGlobex(renamed.name);
      const response = await post(db, await token({ repository: renamed }), report({}, "MAIL"));
      expect([response.status, await response.text()]).toEqual([403, refusal]);
    });

    it("keeps it through a rename to a name that another space had typed (RULARK-143 v1)", async () => {
      await send(db, {});
      await inGlobex("acme/books");
      await send(db, {}, { repository: { id: shop.id, name: "acme/books" } });
      expect(await globexHas()).toBeUndefined();
    });

    it("makes a second space that connects it while the first run is saved wait, and then refuses it", async () => {
      const other = new pg.Client(clientConfig());
      await other.connect();
      try {
        let second: Promise<unknown>;
        await inSpace(db, 1, async (tx) => {
          await acceptEvidence(tx, "SHOP", { githubId: Number(shop.id), name: shop.name });
          second = inReadableSpace(createDb(other), globex, (elsewhere) => connectRepository(elsewhere, "MAIL", { repository: shop.name, by: "Ana" })).then(() => "connected", (error: Error) => error.message);
          expect(await Promise.race([second, new Promise((resolve) => setTimeout(resolve, 200, "waiting"))])).toBe("waiting");
        });
        expect(await second!).toBe(refusal);
      } finally {
        await other.end();
      }
    });
  });

  it("a person in no space is told so, on the web and through an agent", async () => {
    await db.delete(spaceMembers);
    const text = "You are not in any space of this Rulark, so there is no product or Rule to show or change.";
    for (const path of ["/", "/products", "/rules/SHOP-001"]) expect(await web(beto, "GET", path)).toMatch(new RegExp(`^403 [^]*${text}`));
    expect(await call(await connectAs(db, beto), "list_products", {})).toContain(text);
  });

  it("a change to a product in one space does not wait for one in another", async () => {
    const other = new pg.Client(clientConfig());
    await other.connect();
    try {
      await other.query("set lock_timeout = '1s'");
      await inReadableSpace(db, 1, async (tx) => {
        await changeProduct(tx, "SHOP", { name: "Bookstore" });
        await inReadableSpace(createDb(other), globex, (elsewhere) => changeProduct(elsewhere, "MAIL", { name: "Letters" }));
      });
    } finally {
      await other.end();
    }
  });

  it("requests of one person at the same moment on one connection each stay in their space", async () => {
    await db.insert(spaceMembers).values({ spaceId: globex, userId: "beto" });
    const reach = reachOf(db, beto, "web");
    const names = await Promise.all(["SHOP", "MAIL", "SHOP", "MAIL"].map((prefix) => reach.at(prefix)((space) => space.listProducts()).then((all) => all.map((p) => p.prefix).join())));
    expect(names).toEqual(["SHOP", "MAIL", "SHOP", "MAIL"]);
  });

  describe("PostgreSQL", () => {
    const tables = async (space: number) =>
      (await db.execute<{ name: string }>(sql`select relname as name from pg_class where relnamespace = ${`space_${space}`}::regnamespace and relkind = 'r' order by 1`)).rows.map((r) => r.name);
    const refusal = (work: Promise<unknown>) => work.then(() => "allowed", (error: { cause?: { code?: string } }) => error.cause?.code);

    it("shows and changes no row of another space, in any table, and gives a space no way to the shared tables", async () => {
      const names = await tables(1);
      expect(names).toContain("rule_versions");
      const inGlobex = <T>(work: (tx: Tx) => Promise<T>) => inSpace(db, globex, work);
      for (const name of names) {
        const table = sql.raw(`space_1.${name}`);
        expect({ name, seen: (await inGlobex((tx) => tx.execute(sql`select 1 from ${table}`))).rows.length }).toEqual({ name, seen: 0 });
        expect({ name, removed: (await inGlobex((tx) => tx.execute(sql`delete from ${table}`))).rowCount }).toEqual({ name, removed: 0 });
      }
      expect((await listRuleRecords(db)).length).toBe(2);
      expect(await refusal(inGlobex((tx) => tx.execute(sql`insert into space_1.products (name, prefix) values ('Shoes', 'SHOES')`)))).toBe("42501");

      const shared = (await db.execute<{ name: string }>(sql`select relname as name from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'v')`)).rows.map((r) => r.name);
      expect(shared).toEqual(expect.arrayContaining(["users", "sessions", "space_members", "space_prefixes"]));
      for (const name of shared) expect({ name, refusal: await refusal(inGlobex((tx) => tx.execute(sql.raw(`select 1 from public.${name}`)))) }).toEqual({ name, refusal: "42501" });
      for (const run of ["rulark_create_space('Mine', 'ana')", "rulark_migrate_space(1)"]) expect(await refusal(inGlobex((tx) => tx.execute(sql.raw(`select public.${run}`))))).toBe("42501");
    });

    it("refuses to change a settled version in every space", async () => {
      const inGlobex = <T>(work: (tx: SpaceTx) => Promise<T>) => inReadableSpace(db, globex, work);
      await inGlobex((tx) => approvePending(tx, "MAIL-001"));
      for (const change of ["update rule_versions set sentence = 'Changed.'", "delete from rule_versions"]) {
        expect(await refusal(inGlobex((tx) => tx.execute(sql.raw(change))))).toBe("23000");
        expect(await refusal(inSpace(db, 1, (tx) => tx.execute(sql.raw(change))))).toBe("23000");
      }
    });

    it("gives a new space the same tables as the first one, which came from before spaces existed", async () => {
      const shape = async (space: number) => {
        const home = `space_${space}`;
        const { rows } = await db.execute<{ part: string }>(sql`
          select 'column ' || table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '') as part from information_schema.columns where table_schema = ${home}
          union all select 'constraint ' || conrelid::regclass || ' ' || conname || ' ' || replace(pg_get_constraintdef(oid), ' NOT VALID', '') from pg_constraint where connamespace = ${home}::regnamespace
          union all select 'index ' || indexdef from pg_indexes where schemaname = ${home}
          union all select 'trigger ' || pg_get_triggerdef(oid) from pg_trigger where not tgisinternal and tgrelid in (select oid from pg_class where relnamespace = ${home}::regnamespace)
          union all select 'policy ' || tablename || ' ' || policyname || ' ' || cmd || ' ' || qual from pg_policies where schemaname = ${home}
          union all select 'open ' || relname || ' ' || relrowsecurity || ' ' || coalesce(relacl::text, '') from pg_class where relnamespace = ${home}::regnamespace and relkind in ('r', 'S')
          union all select 'function ' || proname || ' ' || prosrc from pg_proc where pronamespace = ${home}::regnamespace`);
        return rows.map((r) => r.part.replaceAll(`${home}.`, "").replaceAll(home, "home")).sort();
      };
      expect((await shape(1)).length).toBeGreaterThan(50);
      expect(await shape(globex)).toEqual(await shape(1));
    });
  });
});
