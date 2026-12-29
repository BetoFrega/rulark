import { eq, sql } from "drizzle-orm";
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SpaceDb } from "../src/core/texts";
import { plans } from "../src/cloud/plans";
import { type Limits } from "../src/core/limits";
import { type Person, reachOf } from "../src/core/spaces";
import { createDb } from "../src/db/client";
import { spaceMembers, spaceRuleLimits, spaces, spaceTrials, users } from "../src/db/schema";
import { clientConfig } from "#test-env";
import { withTestDb } from "./db";
import { connectMcp, failOnLog } from "./mcp-client";

// A block of its own: in the Workers runtime every test file shares one top level, and so its hooks.
describe("plans of Rulark Cloud", () => {
  let db: SpaceDb;
  let close: () => Promise<void>;
  const ana: Person = { login: "Ana", userId: "ana" };

  beforeEach(async () => {
    ({ db, close } = await withTestDb());
    await db.insert(users).values(["ana", "bruno"].map((id) => ({ id, name: id, email: `${id}@example.com` })));
  });
  afterEach(() => close());

  const reach = (limits: Limits = plans, on = db) => reachOf(on, ana, undefined, { limits });
  const create = (name: string) => reach().spaces.create(name);
  const remove = async (space: number) => {
    await db.execute(sql.raw(`drop schema space_${space} cascade`));
    await db.delete(spaces).where(eq(spaces.id, space));
  };
  const onTrial = async () => (await db.select({ space: spaceTrials.spaceId }).from(spaceTrials)).map((t) => t.space);

  // A space of Ana with the product Mail and this many active Rules.
  async function withRules(rules: number) {
    const space = await create("Acme");
    await reach().in(space)((s) => s.registerProduct({ name: "Mail", prefix: "MAIL" }));
    await db.execute(sql.raw(`insert into space_${space}.rules (product_id, number, area) select id, g, 'A' from space_${space}.products, generate_series(1, ${rules}) g`));
    return space;
  }
  const newRule = (space: number, sentence = "Mail goes out.", limits: Limits = plans) => reach(limits).in(space)((s) => s.createRule({ product: "MAIL", area: "Sending", sentence }));

  describe("spaces a person creates (RULARK-088 v1)", () => {
    it("are one free, then the only trial, and then refused, leaving nothing behind", async () => {
      await create("Acme");
      const globex = await create("Globex");
      expect(await onTrial()).toEqual([globex]);
      await expect(create("Initech")).rejects.toThrow("More spaces need the paid plan");
      expect((await reach().spaces.list()).map((s) => s.name)).toEqual(["Acme", "Globex"]);
      expect((await db.execute(sql`select 1 from pg_namespace where nspname like 'space\_%'`)).rows).toHaveLength(3);
    });

    it("are announced before the one that starts the trial, and only before that one (CLOUD-004 v1)", async () => {
      const said = () => reach().spaces.beforeCreating();
      expect(await said()).toBeUndefined();
      await create("Acme");
      expect(await said()).toBe("You already have a free space, so this one starts your only 30-day trial.");
      await create("Globex");
      expect(await said()).toBeUndefined();
    });

    it("do not give a second trial after the first one is deleted", async () => {
      await create("Acme");
      await remove(await create("Globex"));
      await expect(create("Initech")).rejects.toThrow("More spaces need the paid plan");
    });

    it("free the free one only when it is gone, not when the person leaves it", async () => {
      const acme = await create("Acme");
      await db.delete(spaceMembers).where(eq(spaceMembers.spaceId, acme));
      await create("Globex");
      expect(await onTrial()).toHaveLength(1);
      await remove(acme);
      // Globex, on a trial, still counts as the trial and not as the free one.
      await create("Initech");
      expect(await onTrial()).toHaveLength(1);
    });

    it("do not count the spaces the person was invited to", async () => {
      await db.insert(spaceMembers).values({ spaceId: 1, userId: "ana" });
      await create("Acme");
      expect(await onTrial()).toEqual([]);
    });

    it("are not limited on a hosted Rulark", async () => {
      const hosted = reachOf(db, ana);
      for (const name of ["Acme", "Globex", "Initech"]) await hosted.spaces.create(name);
      expect(await onTrial()).toEqual([]);
    });
  });

  it("give a free space 100 active Rules and a trial 1,000, unless the operator set another limit (RULARK-052 v2, RULARK-098 v1, CLOUD-014 v1)", async () => {
    const free = await create("Acme");
    const trial = await create("Globex");
    const limit = (space: number) => db.transaction((tx) => plans.activeRules(tx, space));
    expect([await limit(free), await limit(trial)]).toEqual([100, 1000]);
    await db.insert(spaceRuleLimits).values([{ spaceId: free, activeRules: 300 }, { spaceId: trial, activeRules: null }]);
    expect([await limit(free), await limit(trial)]).toEqual([300, null]);
  });

  it("give one person one free space when two creations arrive at once (RULARK-088 v1)", async () => {
    const other = new pg.Client(clientConfig());
    await other.connect();
    try {
      await Promise.all([create("Acme"), reach(plans, createDb(other) as unknown as SpaceDb).spaces.create("Globex")]);
      expect(await onTrial()).toHaveLength(1);
    } finally {
      await other.end();
    }
  });

  it("limit what agents create through the app (RULARK-052 v2)", async () => {
    await db.insert(spaceRuleLimits).values({ spaceId: 1, activeRules: 0 });
    const client = await connectMcp({ db, log: failOnLog, limits: plans });
    const result = await client.callTool({ name: "create_rule", arguments: { product: "SHOP", area: "Checkout", sentence: "Carts stay." } });
    expect(JSON.stringify(result.content)).toContain("at most 0 active Rules");
    await client.close();
  });

  it("refuse a new Rule over the limit, and still change the existing ones (RULARK-052 v2)", async () => {
    const space = await withRules(99);
    const last = await newRule(space);
    await expect(newRule(space, "One too many.")).rejects.toThrow("This space holds at most 100 active Rules, and it has 100.");
    await reach().in(space)((s) => s.changeRule(last.id, { sentence: "Mail goes out at once." }));
    await reach().in(space)((s) => s.moveRule(last.id, "put_in_icebox", "Later"));
    const another = await newRule(space, "In its place.");
    await expect(reach().in(space)((s) => s.moveRule(last.id, "take_out_of_icebox", "Now"))).rejects.toThrow("at most 100");
    await reach().in(space)((s) => s.moveRule(another.id, "archive", "No"));
    await reach().in(space)((s) => s.moveRule(last.id, "take_out_of_icebox", "Now"));
    await expect(reach().in(space)((s) => s.moveRule(another.id, "unarchive", "Back"))).rejects.toThrow("at most 100");
  });

  it("do not let two agents take a space past its limit at once (RULARK-052 v2)", async () => {
    const space = await withRules(99);
    await reach().in(space)((s) => s.registerProduct({ name: "Maps", prefix: "MAPS" }));
    const other = new pg.Client(clientConfig());
    await other.connect();
    try {
      const results = await Promise.allSettled([newRule(space), reach(plans, createDb(other) as unknown as SpaceDb).in(space)((s) => s.createRule({ product: "MAPS", area: "A", sentence: "Maps load." }))]);
      expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    } finally {
      await other.end();
    }
  });
});
