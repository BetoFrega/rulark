import { sql } from "drizzle-orm";
import pg from "pg";
import { clientConfig } from "#test-env";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registerProduct } from "../src/core/products";
import { reachOf } from "../src/core/spaces";
import type { SpaceDb } from "../src/core/texts";
import { createDb } from "../src/db/client";
import { asksForPublicRules, publicResponse } from "../src/cloud/public-pages";
import type { Snapshot } from "../src/cloud/public-rules";
import { edgeCache, type SnapshotCache } from "../src/cloud/snapshot-cache";
import cloud from "../src/cloud/worker";
import type { Instance } from "../src/entry/worker";
import { connect, merged, send } from "./ci";
import { inReadableSpace, newSpace, withTestDb } from "./db";
import { createRule } from "./core";

const origin = "https://rulark.test";
// The space's text is encrypted, as on Rulark Cloud.
const encryption = { masterKey: "test-master-key-not-for-production", sealing: true };
const rulark = { id: "1", name: "BetoFrega/rulark" };

describe("the public Rules of Rulark Cloud", () => {
  let db: SpaceDb;
  let close: () => Promise<void>;
  let reads: number;
  let held: Snapshot | undefined;
  let down: boolean;
  let limited: string[];
  let allowed: boolean;

  const cache: SnapshotCache = {
    get: async () => held,
    put: async (snapshot) => void (held = snapshot),
  };
  const instance: Instance = {
    limit: async (_request, scope) => {
      limited.push(scope);
      return allowed;
    },
    withDb: async (work) => {
      if (down) throw new Error("the database is down");
      reads++;
      const client = new pg.Client(clientConfig());
      await client.connect();
      try {
        return await work(createDb(client), encryption);
      } finally {
        await client.end();
      }
    },
  };
  const visit = async (path: string) => {
    const response = await publicResponse(new Request(origin + path), instance, cache);
    const text = await response.text();
    // The content, without the styles and the script, which every page of the app has.
    return { status: response.status, html: /<main[^>]*>(.*)<\/main>/s.exec(text)![1]!.replace(/<style>.*?<\/style>/s, "") };
  };
  // What the maintainer does in the web app, stored encrypted.
  const as = (login: string) => reachOf(db, { login, userId: null }, "web", encryption);
  const rule = async (sentence: string, more: { product?: string; area?: string; reason?: string; examples?: string[] } = {}) =>
    (await as("BetoFrega").own((space) => space.createRule({ product: "RULARK", area: "Access", sentence, ...more }))).id;
  const approve = (id: string, by = "BetoFrega") =>
    as(by).own(async (space) => space.approveRule(id, (await space.getRule(id)).pending!));
  const approved = async (sentence: string, more?: Parameters<typeof rule>[1]) => {
    const id = await rule(sentence, more);
    await approve(id);
    return id;
  };

  beforeEach(async () => {
    ({ db, close } = await withTestDb());
    await registerProduct(db, { name: "Rulark", prefix: "RULARK" });
    reads = 0;
    held = undefined;
    down = false;
    limited = [];
    allowed = true;
  });
  afterEach(() => close());

  it("RULARK-208 v1, RULARK-209 v1: lists and opens an approved Rule with its versions, examples, dates, login and marks", async () => {
    const id = await approved("A refund takes 14 days.", { area: "Refunds", examples: ["Given day 15, then refused."] });
    await as("BetoFrega").own((space) => space.changeRule(id, { sentence: "A refund takes 30 days.", changeReason: "Secret why." }));
    await approve(id);
    await connect(db, "RULARK", rulark.name);
    await send(db, { pullRequests: [merged(7, `Implements ${id} v2`)] }, { repository: rulark, product: "RULARK" });

    const list = await visit("/public/products/RULARK");
    expect(list.status).toBe(200);
    expect(list.html).toContain("This is the only approved one");
    expect(list.html).toContain("A refund takes 30 days.");
    expect(list.html).toContain(`href="/public/rules/${id}"`);
    const page = await visit(`/public/rules/${id.toLowerCase()}`);
    expect(page.status).toBe(200);
    for (const shown of ["v2 approved by BetoFrega", "v1 to ", "14", "Given day 15, then refused.", "Merged v2"]) expect(page.html).toContain(shown);
    expect(page.html).not.toContain("Secret why");
  });

  it("RULARK-208 v1: shows nothing that is pending, withdrawn, questioned, set aside, of another product or of another space", async () => {
    const open = await approved("Open sentence.", { reason: "Secret reason." });
    // A change that waits, with a question and its answer, on a Rule with a priority, a take and a refinement mark.
    await as("BetoFrega").own((space) => space.changeRule(open, { sentence: "Secret pending.", examples: ["Secret example."], changeReason: "Secret change reason." }));
    await as("BetoFrega").own(async (space) => {
      const { pending } = await space.askQuestion(open, { version: 2, reason: "Secret question?" });
      await space.answerQuestion(open, { question: pending!.questions[0]!.id, answer: "Secret answer." });
      await space.setPriority(open, "high");
      await space.takeDelta(open, 1);
      await space.setRefinement(open, true);
    });
    // The questioned change is replaced, and its successor withdrawn.
    await as("BetoFrega").own((space) => space.changeRule(open, { sentence: "Secret second change.", changeReason: "Secret." }));
    await as("BetoFrega").own((space) => space.withdrawPending(open, { reason: "Secret withdrawal." }));

    const never = await rule("Secret never approved.");
    const archived = await approved("Secret archived.", { area: "Secret Area" });
    await as("BetoFrega").own((space) => space.moveRule(archived, "archive", "Secret move."));
    const iced = await rule("Secret iced.");
    await as("BetoFrega").own((space) => space.moveRule(iced, "put_in_icebox", "Secret move."));
    const other = (await createRule(db, { product: "SHOP", area: "Secret Area", sentence: "Secret of another product." })).id;
    await as("BetoFrega").own(async (space) => space.approveRule(other, (await space.getRule(other)).pending!));
    const { id: globex } = await newSpace(db, "Globex", "ana");
    const foreign = await inReadableSpace(db, globex, async (tx) => {
      await registerProduct(tx, { name: "Secret Mail", prefix: "MAIL" });
      return (await createRule(tx, { product: "MAIL", area: "Secret Area", sentence: "Secret of Globex." })).id;
    });

    const list = await visit("/public/products/RULARK?q=Secret&refinement=marked");
    const page = await visit(`/public/rules/${open}?questions=open`);
    for (const { html } of [list, page]) {
      expect(html).toContain("Open sentence.");
      expect(html).not.toMatch(/Secret|SHOP-|MAIL-|High|refine|Take|BetoFrega\//);
    }
    expect(list.html).toContain("This is the only approved one");

    // Every address without a public Rule answers the same, whether or not a Rule is there.
    const unknown = await visit("/public/rules/RULARK-999");
    expect(unknown.status).toBe(404);
    for (const path of [never, archived, iced, other, foreign, "nonsense", "RULARK", "RULARK-99999999999", `${open}/history`, ""]) {
      expect(await visit(`/public/rules/${path}`), path).toEqual(unknown);
    }
    expect(unknown.html).toContain('href="/public/products/RULARK"');
  });

  it("RULARK-211 v1: shows nothing of a restricted product", async () => {
    const id = await approved("Now restricted.");
    await db.execute(sql`update space_1.products set restricted = true where prefix = 'RULARK'`);
    expect((await visit("/public/products/RULARK")).html).not.toContain("Now restricted.");
    expect((await visit(`/public/rules/${id}`)).status).toBe(404);
  });

  it("RULARK-209 v1: names whoever approved", async () => {
    const id = await rule("Approved by a member.");
    await approve(id, "ana");
    expect((await visit(`/public/rules/${id}`)).html).toContain("v1 approved by ana on");
  });

  it("RULARK-209 v1: says a version is Merged without a link to the proof or the name of the repository", async () => {
    const id = await approved("Built elsewhere.");
    const other = { id: "2", name: "BetoFrega/secret-repository" };
    await connect(db, "RULARK", other.name);
    await send(db, { pullRequests: [merged(1, `Implements ${id} v1`)] }, { repository: other, product: "RULARK" });
    for (const path of ["/public/products/RULARK", `/public/rules/${id}`]) {
      const { html } = await visit(path);
      expect(html).toContain("Merged v1");
      expect(html).not.toMatch(/secret-repository|github\.com/);
    }
  });

  it("RULARK-210 v1: reads the database once an hour, whatever is asked, and says when it read", async () => {
    const id = await approved("Read once.");
    await visit("/public/products/RULARK");
    for (const path of [`/public/rules/${id}`, "/public/rules/RULARK-999", "/public/products/RULARK?x=1"]) await visit(path);
    expect(reads).toBe(1);

    await as("BetoFrega").own((space) => space.moveRule(id, "archive", "Gone."));
    held = { ...held!, readAt: new Date(Date.now() - 59 * 60 * 1000).toISOString() };
    expect((await visit("/public/products/RULARK")).html).toContain("Read once.");
    held = { ...held!, readAt: new Date(Date.now() - 60 * 60 * 1000).toISOString() };
    const later = await visit("/public/products/RULARK");
    expect(later.html).not.toContain("Read once.");
    expect(later.html).toContain("Read from Rulark on");
    expect(reads).toBe(2);
  });

  it("RULARK-210 v1: says the Rules are unavailable when the hour passed and the database cannot be read", async () => {
    await approved("Stale sentence.");
    await visit("/public/products/RULARK");
    held = { ...held!, readAt: new Date(Date.now() - 61 * 60 * 1000).toISOString() };
    down = true;
    const response = await visit("/public/products/RULARK");
    expect(response.status).toBe(503);
    expect(response.html).not.toContain("Stale sentence.");
    expect(response.html).not.toContain("the database is down");
  });

  it("limits visitors apart from sign-in, before reading anything", async () => {
    allowed = false;
    expect((await visit("/public/products/RULARK")).status).toBe(429);
    expect(limited).toEqual(["public:"]);
    expect(reads).toBe(0);
  });

  it("counts visitors apart from sign-in, and answers what browsers ask on their own, without a database", async () => {
    const keys: string[] = [];
    const env = {
      BETTER_AUTH_URL: origin,
      BETTER_AUTH_SECRET: "test-secret",
      GITHUB_CLIENT_ID: "test",
      GITHUB_CLIENT_SECRET: "test",
      ALLOWED_GITHUB_IDS: "1",
      RULARK_MASTER_KEY: encryption.masterKey,
      HYPERDRIVE: {
        get connectionString(): string {
          throw new Error("asked for the database");
        },
      },
      RATE_LIMIT_OPEN_ROUTES: { limit: async ({ key }: { key: string }) => (keys.push(key), { success: false }) },
    };
    const ask = async (path: string) => (await cloud.fetch(new Request(origin + path, { headers: { "cf-connecting-ip": "203.0.113.7" } }), env, { waitUntil: () => {} })).status;
    expect([await ask("/public/products/RULARK"), await ask("/favicon.ico"), await ask("/robots.txt")]).toEqual([429, 404, 404]);
    expect(keys).toEqual(["public:203.0.113.7"]);
  });

  // Node has no such cache.
  it.skipIf(!("caches" in globalThis))("RULARK-210 v1: shares what it read between instances of a location", async () => {
    const key = `${origin}/public/rules.json?${crypto.randomUUID()}`;
    const snapshot: Snapshot = { readAt: new Date().toISOString(), rules: [] };
    await edgeCache(key).put(snapshot);
    expect(await edgeCache(key).get()).toEqual(snapshot);
  });

  it("answers only reads under /public/", () => {
    const asks = (path: string, method = "GET") => asksForPublicRules(new Request(origin + path, { method }));
    expect([asks("/public/products/RULARK"), asks("/public/rules/RULARK-001", "HEAD")]).toEqual([true, true]);
    expect([asks("/public/products/RULARK", "POST"), asks("/public.json"), asks("/public"), asks("/rules/RULARK-001"), asks("/mcp")]).toEqual([false, false, false, false, false]);
  });
});
