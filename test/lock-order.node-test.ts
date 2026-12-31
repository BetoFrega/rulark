import type pg from "pg";
import { sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { getRule } from "../src/core/rules";
import type { SpaceDb } from "../src/core/texts";
import { approvePending, connectInFirstSpace, spaceDb, withTestDb } from "./db";
import { changeRule, createRule } from "./core";

// Two connections to PostgreSQL, so Node only. A third one holds the product, which puts the two writes in the order
// that deadlocks when one of them takes a Rule's lock before the product's.
let db: SpaceDb;
let close: () => Promise<void>;
let clients: pg.Client[];

beforeEach(async () => {
  ({ db, close } = await withTestDb());
  clients = await Promise.all([connectInFirstSpace(), connectInFirstSpace(), connectInFirstSpace()]);
});
afterEach(async () => {
  await Promise.all(clients.map((c) => c.end()));
  await close();
});

const waiting = (count: number) =>
  expect.poll(async () => Number((await db.execute<{ n: string }>(sql`select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'`)).rows[0]!.n)).toBe(count);

describe("the order of locks", () => {
  for (const [name, write, outcome] of [
    ["changes the sentence of", (on: SpaceDb, id: string, cited: string) => changeRule(on, id, { sentence: `Still uses [the options](${cited}).`, changeReason: "Because." }), "done"],
    // It comes second, so it finds the mark that approving the cited Rule put on the citer.
    ["approves", (on: SpaceDb, id: string) => approvePending(on, id), "SHOP-002 is marked for refinement"],
  ] as const) {
    it(`approves a cited Rule while another person ${name} the Rule that cites it`, async () => {
      const add = async (sentence: string) => (await createRule(db, { product: "SHOP", area: "Rules", sentence })).id;
      const cited = await add("Options are few.");
      await approvePending(db, cited);
      const citer = await add(`Uses [the options](${cited}).`);
      await approvePending(db, citer);
      await changeRule(db, cited, { sentence: "Options are many.", changeReason: "Because." });
      await changeRule(db, citer, { sentence: `Also uses [the options](${cited}).`, changeReason: "Because." });
      const [holder, first, second] = clients as [pg.Client, pg.Client, pg.Client];

      await holder.query("begin");
      await holder.query("select id from products for update");
      const approval = approvePending(spaceDb(first), cited);
      await waiting(1);
      const other = write(spaceDb(second), citer, cited).then(() => "done", (error: Error) => error.message);
      await waiting(2);
      await holder.query("commit");

      await approval;
      expect(await other).toContain(outcome);
      expect((await getRule(db, cited)).approved!.number).toBe(2);
    });
  }
});
