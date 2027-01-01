import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { InstanceData } from "../src/core/account";
import { setSpaceBlocked } from "../src/core/blocks";
import { eraseDueSpaces } from "../src/core/deletion";
import { eraseSpace } from "../src/core/erase-space";
import { SpaceFrozen } from "../src/core/frozen";
import { makeInvite } from "../src/core/invites";
import { type Role, roles } from "../src/core/roles";
import type { Person } from "../src/core/reach";
import { reachesOf, reachOf } from "../src/core/spaces";
import type { SpaceDb } from "../src/core/texts";
import { spaceDeletionLinks, spaceMembers, spaceRoles, spaces, users } from "../src/db/schema";
import type { Log } from "../src/log";
import { createMcpServer } from "../src/mcp/server";
import type { Email, SendEmail } from "../src/web/invite-email";
import { createWebApp, type WebEnv } from "../src/web/routes";
import { merged, post, report, shop, token } from "./ci";
import { stepsIn } from "./core";
import { connectInFirstSpace, newSpace, withTestDb } from "./db";
import { connectMcp, failOnLog } from "./mcp-client";

const origin = "http://rulark.test";
const DAY = 24 * 60 * 60 * 1000;

// A block of its own: in the Workers runtime every test file shares one top level, and so its hooks.
describe("deleting a space", () => {
  let db: SpaceDb;
  let close: () => Promise<void>;
  let sent: Email[];
  let sendEmail: SendEmail | undefined;
  let instance: InstanceData | undefined;
  let log: Log;
  // Ana and Bruno administer Acme, where Carla writes. Ana also administers Globex.
  let acme: number;
  let globex: number;
  const ana: Person = { login: "Ana", userId: "ana" };
  const bruno: Person = { login: "Bruno", userId: "bruno" };
  const carla: Person = { login: "Carla", userId: "carla" };

  const add = async (space: number, person: Person, own: readonly Role[]) => {
    await db.insert(spaceMembers).values({ spaceId: space, userId: person.userId! });
    await db.insert(spaceRoles).values(own.map((role) => ({ spaceId: space, userId: person.userId!, role, givenBy: "Ana" })));
  };

  beforeEach(async () => {
    ({ db, close } = await withTestDb());
    ({ id: acme } = await newSpace(db, "Acme", "ana"));
    ({ id: globex } = await newSpace(db, "Globex", "globex-founder"));
    await db.update(users).set({ githubLogin: "Ana" }).where(eq(users.id, "ana"));
    for (const { login, userId } of [bruno, carla]) await db.insert(users).values({ id: userId!, name: login, email: `${userId}@example.com`, githubLogin: login });
    await add(acme, bruno, roles);
    await add(acme, carla, ["writes", "approves"]);
    await add(globex, ana, roles);
    for (const [space, name, prefix] of [[acme, "Checkout", "CHECKOUT"], [globex, "Maps", "MAPS"]] as const) {
      const s = stepsIn(reachOf(db, ana, "web").in(space));
      await s.registerProduct({ name, prefix });
      await s.createRule({ product: prefix, area: "A", sentence: `A Rule of ${name}.` });
      await s.askQuestion(`${prefix}-001`, { version: 1, reason: "Really?" });
    }
    sent = [];
    sendEmail = async (email) => void sent.push(email);
    log = failOnLog;
    instance = undefined;
  });
  afterEach(() => close());

  const web = async (person: Person, method: "GET" | "POST", path: string, fields: Record<string, string> = {}, cookie = "") => {
    const app = new Hono<WebEnv>();
    app.use(async (c, next) => {
      c.set("person", person);
      await next();
    });
    app.route("/", createWebApp({ reachOf: (p, preferred) => reachOf(db, p, "web", undefined, preferred, undefined, instance), log, canSignOut: true, sendEmail }));
    const headers = { origin, cookie, "content-type": "application/x-www-form-urlencoded" };
    const response = await app.fetch(new Request(origin + path, method === "POST" ? { method, headers, body: new URLSearchParams(fields).toString() } : { headers: { cookie } }));
    return { status: response.status, html: (await response.text()).replaceAll("&#39;", "'").replaceAll("&amp;", "&") };
  };
  const agent = async (person: Person) => {
    const transport = new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), {
      fetch: async (input, init) => createMcpHandler(() => createMcpServer({ reachAs: reachesOf(db, person), log, webOrigin: origin })).fetch(new Request(input, init)),
    });
    const client = new Client({ name: "test", version: "0.0.0" });
    await client.connect(transport);
    return client;
  };
  const tokenIn = (email: Email) => /\/delete-space\?token=([0-9a-f]{64})/.exec(email.text)![1]!;
  const open = (person: Person, token: string) => web(person, "GET", "/delete-space", {}, `rulark_deletion=${token}`);
  const confirm = (person: Person, token: string) => web(person, "POST", "/delete-space", { token });
  const ask = async (person: Person = ana) => {
    sent = [];
    await web(person, "POST", `/spaces/${acme}/delete`);
    return tokenIn(sent[0]!);
  };
  const schedule = async () => {
    await confirm(ana, await ask());
    sent = [];
  };
  const members = async (person: Person = ana) => (await web(person, "GET", `/settings/space?space=${acme}`)).html;
  const deletionDate = async () => (await db.select({ at: spaces.deletesAt }).from(spaces).where(eq(spaces.id, acme)))[0]?.at;
  const passed = () => db.update(spaces).set({ deletesAt: sql`now() - interval '1 second'` }).where(eq(spaces.id, acme));
  // Every row anywhere in the shared tables that says it belongs to the space.
  const rowsOf = async (space: number) => {
    const { rows } = await db.execute<{ table: string }>(sql`select table_name as table from information_schema.columns where table_schema = 'public' and column_name = 'space_id'`);
    const left: string[] = [];
    for (const { table } of [...rows, { table: "spaces" }]) {
      const column = table === "spaces" ? "id" : "space_id";
      const found = await db.execute<{ n: number }>(sql`select count(*)::int as n from public.${sql.identifier(table)} where ${sql.identifier(column)} = ${space}`);
      if (found.rows[0]!.n > 0) left.push(table);
    }
    const schema = await db.execute(sql`select 1 from pg_namespace where nspname = ${`space_${space}`}`);
    return schema.rows.length > 0 ? [...left, "schema"] : left;
  };

  it("writes to the address the instance confirmed, the link and the notice to the administrators alike (RULARK-056 v1)", async () => {
    await db.update(users).set({ githubId: "7" }).where(eq(users.id, "ana"));
    instance = { admits: async () => false, data: async () => ({}), erase: () => [], expire: async () => {}, address: async (_db, githubId) => (githubId === "7" ? "ana@acme.example" : undefined) };
    const token = await ask();
    expect(sent.map((e) => e.to)).toEqual(["ana@acme.example"]);
    sent = [];
    await confirm(ana, token);
    expect(sent.map((e) => e.to).sort()).toEqual(["ana@acme.example", "bruno@example.com"]);
  });

  it("schedules nothing until the person who asked confirms the link, once (RULARK-054 v3)", async () => {
    const token = await ask();
    expect(sent.map((e) => e.to)).toEqual(["ana@example.com"]);
    // Opening it, as a mail scanner might, changes nothing.
    expect((await open(ana, token)).html).toContain("Schedule the deletion of Acme");
    expect(await deletionDate()).toBeNull();
    // Nobody else can use it.
    expect((await confirm(bruno, token)).status).toBe(404);
    expect(await deletionDate()).toBeNull();
    expect((await confirm(ana, token)).html).toContain("Acme will be deleted");
    expect(Math.round(((await deletionDate())!.getTime() - Date.now()) / DAY)).toBe(7);
    expect((await confirm(ana, token)).status).toBe(404);
  });

  it("does not take a link after an hour, or of who no longer administers the space (RULARK-054 v3)", async () => {
    const old = await ask();
    await db.update(spaceDeletionLinks).set({ madeAt: sql`now() - interval '61 minutes'` });
    expect((await confirm(ana, old)).status).toBe(404);
    const demoted = await ask(bruno);
    await db.delete(spaceRoles).where(eq(spaceRoles.userId, "bruno"));
    expect((await confirm(bruno, demoted)).status).toBe(404);
    expect(await deletionDate()).toBeNull();
  });

  it("asks only who administers the whole space, and without email says who deletes a space (RULARK-054 v3)", async () => {
    await web(carla, "POST", `/spaces/${acme}/delete`);
    expect(sent).toEqual([]);
    expect(await members()).toContain("Delete the space");
    sendEmail = undefined;
    expect(await members()).toContain("Ask whoever operates this Rulark to delete it.");
    expect(await members()).not.toContain(`/spaces/${acme}/delete`);
    expect((await web(ana, "POST", `/spaces/${acme}/delete`)).status).toBe(422);
  });

  it("offers an agent no tool that deletes a space (RULARK-054 v3)", async () => {
    const mcp = await connectMcp({ db, log });
    const names = (await mcp.listTools()).tools.map((t) => t.name);
    expect(names.filter((n) => /space|delete/.test(n))).toEqual([]);
    await mcp.close();
  });

  it("keeps a frozen space readable, says when it goes, and refuses every change (RULARK-055 v1)", async () => {
    const { token: invite } = await makeInvite(db, acme, { roles: [], products: null, email: null, by: "ana" });
    await schedule();
    const day = (await deletionDate())!.toISOString().slice(0, 10);
    const rule = await web(carla, "GET", "/rules/CHECKOUT-001");
    expect(rule.html).toContain("A Rule of Checkout.");
    expect(rule.html).toContain("This space is being deleted");
    expect(rule.html).toContain(day);
    expect((await web(carla, "GET", "/settings/products/CHECKOUT")).html).toContain("This space is being deleted");

    const reach = reachOf(db, ana, "web").in(acme);
    for (const change of [
      () => reach((s) => s.createRule({ product: "CHECKOUT", area: "A", sentence: "Another." })),
      () => reach((s) => s.askQuestion("CHECKOUT-001", { version: 1, reason: "Why?" })),
      () => reach((s) => s.moveRule("CHECKOUT-001", "archive", "no")),
      () => reach((s) => s.changeProduct("CHECKOUT", { name: "Till" })),
      () => reach((s) => s.connectRepository("CHECKOUT", "acme/shop")),
      () => reachOf(db, ana, "web").spaces.rename(acme, "Other"),
      () => reachOf(db, ana, "web").members.remove(acme, "carla"),
      () => reachOf(db, carla, "web").members.leave(acme),
      () => reachOf(db, ana, "web").members.invite(acme, { roles: [], products: null, email: null }),
      () => reachOf(db, { login: "globex-founder", userId: "globex-founder" }, "web").invitation(invite).accept(),
    ]) {
      await expect(change()).rejects.toThrow(SpaceFrozen);
    }
    const approve = await web(carla, "POST", "/rules/CHECKOUT-001/approve", { reviewed: JSON.stringify({ sentence: "A Rule of Checkout.", examples: [], reason: null, changeReason: null }) });
    expect([approve.status, approve.html.includes("being deleted")]).toEqual([422, true]);
    const mcp = await agent(ana);
    const created = await mcp.callTool({ name: "create_rule", arguments: { product: "CHECKOUT", area: "A", sentence: "Another.", request: "asked" } });
    expect((await mcp.callTool({ name: "get_rule", arguments: { id: "CHECKOUT-001" } })).isError).toBeFalsy();
    expect([created.isError, JSON.stringify(created.content).includes("being deleted")]).toEqual([true, true]);
    await mcp.close();
    // The other space of the same person takes changes as before.
    await reachOf(db, ana, "web").in(globex)((s) => s.createRule({ product: "MAPS", area: "A", sentence: "Another." }));
  });

  it("refuses what the CI of its repository sends (RULARK-055 v1)", async () => {
    await reachOf(db, ana, "web").in(acme)((s) => s.connectRepository("CHECKOUT", shop.name));
    const send = async () => post(db, await token(), report({ pullRequests: [merged(1, "Implements CHECKOUT-001 v1")] }, "CHECKOUT"));
    await schedule();
    const refused = await send();
    expect([refused.status, (await refused.text()).includes("being deleted")]).toEqual([409, true]);
    await web(bruno, "POST", `/spaces/${acme}/keep`);
    expect((await send()).status).toBe(200);
  });

  it("emails everyone who administers it, and any of them cancels (RULARK-056 v1)", async () => {
    const token = await ask();
    sent = [];
    await confirm(ana, token);
    expect(sent.map((e) => e.to).sort()).toEqual(["ana@example.com", "bruno@example.com"]);
    expect(sent[0]!.text).toContain("Ana scheduled the deletion of the space Acme");
    expect(await members(carla)).not.toContain("Cancel the deletion");
    expect((await web(carla, "POST", `/spaces/${acme}/keep`)).status).toBe(403);
    expect((await web(bruno, "POST", `/spaces/${acme}/keep`)).html).toContain("The deletion is canceled");
    expect(await members()).toContain("Bruno canceled the deletion of this space");
    await reachOf(db, ana, "web").in(acme)((s) => s.createRule({ product: "CHECKOUT", area: "A", sentence: "Another." }));
  });

  it("refuses a write that was starting when the deletion was scheduled (RULARK-055 v1)", async () => {
    const other = await connectInFirstSpace();
    try {
      await other.query("begin");
      await other.query("update public.spaces set deletes_at = now() + interval '7 days' where id = $1", [acme]);
      const write = reachOf(db, ana, "web").in(acme)((s) => s.createRule({ product: "CHECKOUT", area: "A", sentence: "Late." }));
      const refused = expect(write).rejects.toThrow(SpaceFrozen);
      await new Promise((resolve) => setTimeout(resolve, 100));
      await other.query("commit");
      await refused;
    } finally {
      await other.end();
    }
  });

  it("erases it at once after its name and a second link (RULARK-057 v2)", async () => {
    await schedule();
    await web(ana, "POST", `/spaces/${acme}/delete-now`, { name: "acme corp" });
    expect(sent).toEqual([]);
    await web(ana, "POST", `/spaces/${acme}/delete-now`, { name: "Acme" });
    const token = tokenIn(sent[0]!);
    expect((await open(ana, token)).html).toContain("Erase Acme now");
    expect(await rowsOf(acme)).toContain("schema");
    const logged: unknown[] = [];
    log = (event, fields) => void logged.push([event, fields]);
    expect((await confirm(ana, token)).html).toContain("Acme is deleted");
    expect(logged).toEqual([["space.erased", { space: acme }]]);
    expect(await rowsOf(acme)).toEqual([]);
  });

  it("does not erase with a second link once the deletion was canceled (RULARK-057 v2)", async () => {
    await schedule();
    await web(ana, "POST", `/spaces/${acme}/delete-now`, { name: "Acme" });
    const token = tokenIn(sent[0]!);
    await web(bruno, "POST", `/spaces/${acme}/keep`);
    expect((await confirm(ana, token)).status).toBe(404);
    expect(await rowsOf(acme)).toContain("schema");
  });

  it("erases everything of a due space, keeps its prefixes, and leaves the others (RULARK-058 v1)", async () => {
    await makeInvite(db, acme, { roles: [], products: null, email: "x@example.com", by: "ana" });
    // Not due yet: neither the daily run nor a call for this space erases it.
    await schedule();
    expect(await eraseDueSpaces(db)).toEqual({ erased: [], failures: [] });
    await expect(eraseSpace(db, acme)).rejects.toThrow();
    await expect(eraseSpace(db, globex)).rejects.toThrow();

    await passed();
    expect(await eraseDueSpaces(db)).toEqual({ erased: [acme], failures: [] });
    expect(await rowsOf(acme)).toEqual([]);
    expect((await web(carla, "GET", "/rules/CHECKOUT-001")).status).toBe((await web(carla, "GET", "/rules/NOPE-001")).status);
    expect((await web(ana, "GET", "/rules/MAPS-001")).html).toContain("A Rule of Maps.");
    await expect(reachOf(db, ana, "web").in(globex)((s) => s.registerProduct({ name: "Till", prefix: "CHECKOUT" }))).rejects.toThrow("The prefix CHECKOUT is taken");
  });

  it("does not erase a blocked space, which its members cannot keep meanwhile (RULARK-035 v3)", async () => {
    await schedule();
    await passed();
    await setSpaceBlocked(db, "CHECKOUT", true);
    expect(await eraseDueSpaces(db)).toEqual({ erased: [], failures: [] });
    await setSpaceBlocked(db, "CHECKOUT", false);
    expect((await eraseDueSpaces(db)).erased).toEqual([acme]);
  });

  it("erases the links that expired in the daily run", async () => {
    await ask();
    await db.update(spaceDeletionLinks).set({ madeAt: sql`now() - interval '2 hours'` });
    await ask(bruno);
    await eraseDueSpaces(db);
    expect((await db.select().from(spaceDeletionLinks)).map((l) => l.userId)).toEqual(["bruno"]);
  });

  it("leaves a space whose erasure fails for the next run", async () => {
    await schedule();
    await passed();
    await db.execute(sql`create table kept_by_the_test (space integer references spaces (id))`);
    try {
      await db.execute(sql`insert into kept_by_the_test values (${acme})`);
      const run = await eraseDueSpaces(db);
      expect(run.erased).toEqual([]);
      expect(run.failures.map((f) => f.space)).toEqual([acme]);
      expect(await rowsOf(acme)).toContain("schema");
    } finally {
      await db.execute(sql`drop table kept_by_the_test`);
    }
    expect((await eraseDueSpaces(db)).erased).toEqual([acme]);
  });
});
