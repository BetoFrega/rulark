import { waitingTransitions } from "../waiting-scenario";
import { env } from "cloudflare:workers";
import { applyD1Migrations, runInDurableObject } from "cloudflare:test";
import { drizzle } from "drizzle-orm/d1";
import type { D1Database, DurableObjectNamespace } from "@cloudflare/workers-types";
import { expect, test } from "vitest";
import { registerProduct } from "../../src/core/products";
import { getRule, listRules } from "../../src/core/rules";
import { readableTexts, type SpaceDb, viewOf } from "../../src/core/texts";
import { holdSpace } from "../../src/db/held-space";
import { spaces } from "../../src/db/shared-sqlite-schema";
import { openSpaceDatabase } from "../../src/db/space-sqlite";
import { changeRule, createRule } from "../core";
import { approvePending } from "../db";

const { DB, MIGRATIONS, SPACE } = env as unknown as { DB: D1Database; MIGRATIONS: Parameters<typeof applyD1Migrations>[1]; SPACE: DurableObjectNamespace };

// A statement of a space's SQLite takes at most 100 values, and a product has more Rules than that.
test("RULARK-285 v1: marks more citers than one statement can name", { timeout: 60_000 }, async () => {
  await applyD1Migrations(DB, MIGRATIONS);
  const d1 = drizzle(DB);
  await d1.insert(spaces).values({ id: 2, name: "Citers" });
  await runInDurableObject(SPACE.get(SPACE.idFromName("citations")), async (_instance, state) => {
    const own = await openSpaceDatabase(state.storage);
    Object.assign(own, { transaction: (work: (tx: unknown) => Promise<unknown>) => state.storage.transaction(() => work(own)) });
    holdSpace({ space: 2, own: own as never, shared: d1 as never, refuseChanges: () => {}, after: () => {}, dropRepository: async () => {} });
    const db = viewOf(own as unknown as SpaceDb, { texts: readableTexts, visible: undefined });
    await registerProduct(db, { name: "Cite", prefix: "CITE" });
    const add = (sentence: string) => createRule(db, { product: "CITE", area: "A", sentence });
    const { id } = await add("Options.");
    await approvePending(db, id);
    for (let i = 0; i < 105; i++) await add(`Case ${i} of [the options](${id}).`);
    await changeRule(db, id, { sentence: "More options.", changeReason: "Because." });
    await approvePending(db, id);
    expect((await listRules(db, { product: "CITE", markedForRefinement: true })).length).toBe(105);
    expect((await getRule(db, id)).approved!.number).toBe(2);
    // The same states of waiting versions as on PostgreSQL (RULARK-283 v2).
    await registerProduct(db, { name: "Wait", prefix: "WAIT" });
    await waitingTransitions(db, "WAIT");
  });
});
