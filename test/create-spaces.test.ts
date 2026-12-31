import { eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SpaceDb } from "../src/core/texts";
import type { Person } from "../src/core/reach";
import { reachOf } from "../src/core/spaces";
import { validSpaceName } from "../src/core/space-name";
import { spaceMembers, spaceRoles, spaces, users } from "../src/db/schema";
import { createWebApp, type WebEnv } from "../src/web/routes";
import { withTestDb } from "./db";
import { failOnLog } from "./mcp-client";

const origin = "http://rulark.test";

// A block of its own: in the Workers runtime every test file shares one top level, and so its hooks.
describe("creating spaces", () => {
  let db: SpaceDb;
  let close: () => Promise<void>;
  // Signed in, and in no space.
  const ana: Person = { login: "Ana", userId: "ana" };

  beforeEach(async () => {
    ({ db, close } = await withTestDb());
    await db.insert(users).values({ id: "ana", name: "Ana", email: "ana@example.com" });
  });
  afterEach(() => close());

  // A browser of one person: it keeps its cookies.
  const browser = (person: Person) => {
    const app = new Hono<WebEnv>();
    app.use(async (c, next) => {
      c.set("person", person);
      await next();
    });
    app.route("/", createWebApp({ reachOf: (p, preferred) => reachOf(db, p, "web", undefined, preferred), log: failOnLog, canSignOut: true }));
    const cookies = new Map<string, string>();
    return async (path: string, fields?: Record<string, string>) => {
      const headers = { origin, cookie: [...cookies].map((c) => c.join("=")).join("; "), "content-type": "application/x-www-form-urlencoded" };
      const response = await app.fetch(new Request(origin + path, fields ? { method: "POST", headers, body: new URLSearchParams(fields).toString() } : { headers }));
      for (const set of response.headers.getSetCookie()) {
        const [name, value] = set.split(";")[0]!.split("=");
        cookies.set(name!, value!);
      }
      return { status: response.status, location: response.headers.get("location"), html: await response.text() };
    };
  };

  const mine = () => reachOf(db, ana, "web").spaces.list();

  it("any signed-in person creates one, and is its only member with every role (RULARK-049 v3)", async () => {
    const visit = browser(ana);
    expect((await visit("/")).html).toContain('<a href="/spaces/new">create a space</a>');
    expect(await visit("/spaces", { name: "Acme" })).toMatchObject({ status: 303, location: expect.stringMatching(/^\/\?created=\d+$/) });
    const [acme] = await mine();
    expect(await db.select({ user: spaceMembers.userId }).from(spaceMembers).where(eq(spaceMembers.spaceId, acme!.id))).toEqual([{ user: "ana" }]);
    expect((await db.select({ role: spaceRoles.role }).from(spaceRoles).where(eq(spaceRoles.spaceId, acme!.id))).map((r) => r.role).sort()).toEqual(["administers", "approves", "builds", "writes"]);
    expect((await visit("/products", { space: String(acme!.id), name: "Mail", prefix: "MAIL" })).status).toBe(303);
    expect((await visit(`/settings/products/MAIL`)).html).toContain("<h2>Acme</h2>");
  });

  it("leaves no space behind when creating fails halfway", async () => {
    // The membership is refused after the space has its row.
    await expect(db.execute(sql`select rulark_create_space('Acme', 'nobody')`)).rejects.toThrow();
    expect(await db.select({ id: spaces.id }).from(spaces)).toEqual([{ id: 1 }]);
  });

  it("shows the Rules of one space at a time, the one the person chose (RULARK-051 v1)", async () => {
    const visit = browser(ana);
    for (const [name, prefix] of [["Acme", "MAIL"], ["Globex", "MAPS"]] as const) {
      await visit("/spaces", { name });
      const space = (await mine()).find((s) => s.name === name)!;
      await visit("/products", { space: String(space.id), name, prefix });
      await reachOf(db, ana, "web").at(prefix)((s) => s.createRule({ product: prefix, area: "A", sentence: `A Rule of ${name}.` }));
    }
    const list = async () => (await visit("/")).html;
    expect(await list()).toContain("A Rule of Globex.");
    expect(await list()).not.toContain("A Rule of Acme.");
    const [acme, globex] = await mine();
    await visit(`/spaces/${acme!.id}/switch`, {});
    expect(await list()).toContain("A Rule of Acme.");
    expect(await list()).not.toContain("A Rule of Globex.");
    // A space of someone else is not chosen.
    await visit("/spaces/1/switch", {});
    expect(await list()).toContain("A Rule of Acme.");
    // A form of a page that showed another space still registers there.
    const refused = await visit("/products", { space: String(globex!.id), name: "Shoes", prefix: "!" });
    expect(refused.html).toContain("<h2>Globex</h2>");
    await visit("/products", { space: String(globex!.id), name: "Shoes", prefix: "SHOES" });
    expect((await visit("/settings/products/SHOES?saved=SHOES")).html).toContain("<h2>Globex</h2>");
    // A Rule of another space brings the person to it, with the list and the filters of that space.
    await visit("/rules/MAIL-001");
    expect(await list()).toContain("A Rule of Acme.");
    // The product last opened does not take the person back out of a space they switched to (RULARK-217).
    await visit(`/spaces/${globex!.id}/switch`, {});
    expect(await list()).toContain("A Rule of Globex.");
    expect(await list()).not.toContain("A Rule of Acme.");
  });

  it("says so when a form names a space the person is not in, and saves nothing", async () => {
    const visit = browser(ana);
    await visit("/spaces", { name: "Acme" });
    const gone = await visit("/products", { space: "1", name: "Shoes", prefix: "SHOES" });
    expect([gone.status, gone.html.includes("you are not a member of the space")]).toEqual([422, true]);
  });

  it("lets who administers a space rename it (RULARK-059 v1)", async () => {
    const visit = browser(ana);
    await visit("/spaces", { name: "Acme" });
    const [acme] = await mine();
    expect((await visit(`/spaces/${acme!.id}/name`, { name: "Acme & Co" })).status).toBe(303);
    expect((await mine())[0]!.name).toBe("Acme & Co");
    const refused = await visit(`/spaces/${acme!.id}/name`, { name: "Buy now at example.com" });
    expect([refused.status, refused.html.includes("A name can have only letters")]).toEqual([422, true]);
    await db.delete(spaceRoles).where(eq(spaceRoles.role, "administers"));
    expect((await visit(`/spaces/${acme!.id}/name`, { name: "Mine" })).status).toBe(403);
    expect((await mine())[0]!.name).toBe("Acme & Co");
  });

  it("takes only names without links or phone numbers (RULARK-059 v1)", () => {
    for (const name of ["Johnson & Filhos 2026", "O’Brien's-Team", "Ωμέγα हिन्दी 東京", "a".repeat(40)]) expect(validSpaceName(` ${name} `)).toBe(name.normalize("NFC"));
    for (const blank of ["\u0301", "\u3164"]) expect(() => validSpaceName(blank)).toThrow("A name can have only");
    expect(() => validSpaceName("Buy now at example.com")).toThrow("only letters, digits, spaces, hyphens, apostrophes and ampersands");
    expect(() => validSpaceName("Refund 1 800 555 0199")).toThrow("at most 4 digits");
    expect(() => validSpaceName("a".repeat(41))).toThrow("at most 40 characters");
    expect(() => validSpaceName("   ")).toThrow("must not be blank");
  });

});
