import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import type { DurableObjectNamespace } from "@cloudflare/workers-types";
import { expect, test } from "vitest";
import { connectRepository, registerProduct } from "../../src/core/products";
import { getRule } from "../../src/core/rules";
import { readableTexts, type SpaceDb, viewOf } from "../../src/core/texts";
import { openSpaceDatabase } from "../../src/db/space-sqlite";
import { changeRule, createRule } from "../core";
import { approvePending } from "../db";

const { SPACE } = env as unknown as { SPACE: DurableObjectNamespace };

test("the core registers a product and writes, approves, changes and lists a Rule", async () => {
  await runInDurableObject(SPACE.get(SPACE.idFromName("core")), async (_instance, state) => {
    const own = await openSpaceDatabase(state.storage);
    // As the object will: a transaction goes through its storage.
    Object.assign(own, { transaction: (work: (tx: unknown) => Promise<unknown>) => state.storage.transaction(() => work(own)) });
    const db = viewOf(own as unknown as SpaceDb, { texts: readableTexts, visible: undefined });
    await registerProduct(db, { name: "Shop", prefix: "SHOP" });
    await connectRepository(db, "SHOP", { repository: "acme/shop", by: "ana" });
    const rule = await createRule(db, { product: "SHOP", area: "Cart", sentence: "Paid once.", examples: ["a"], idempotencyKey: "k" });
    await approvePending(db, rule.id);
    await changeRule(db, rule.id, { sentence: "Paid once only.", changeReason: "Clearer." });
    const { id, approved, pending } = await getRule(db, rule.id);
    expect([id, approved?.sentence, pending?.sentence]).toEqual(["SHOP-001", "Paid once.", "Paid once only."]);
  });
});
