import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import type { DurableObjectNamespace, DurableObjectStorage } from "@cloudflare/workers-types";
import { drizzle } from "drizzle-orm/durable-sqlite";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { expect, test } from "vitest";

// Rulark's core reads, awaits encryption, and writes inside one transaction. These tests say which transaction of a
// SQLite Durable Object holds that (docs/slices/cloudflare-migration.md).
const rows = sqliteTable("rows", { value: text("value").notNull() });

type Space = { SPACE: DurableObjectNamespace };

async function valuesAfterFailure(name: string, transaction: (storage: DurableObjectStorage, work: () => Promise<never>) => unknown): Promise<string[]> {
  const namespace = (env as unknown as Space).SPACE;
  return runInDurableObject(namespace.get(namespace.idFromName(name)), async (_instance, state) => {
    state.storage.sql.exec("CREATE TABLE rows (value TEXT NOT NULL)");
    const db = drizzle(state.storage);
    const work = async (): Promise<never> => {
      await db.insert(rows).values({ value: "before the await" });
      await crypto.subtle.digest("SHA-256", new Uint8Array(1));
      await db.insert(rows).values({ value: "after the await" });
      throw new Error("refused");
    };
    await expect(async () => transaction(state.storage, work)).rejects.toThrow("refused");
    return db.select().from(rows).all().map((row) => row.value);
  });
}

test("the transaction of the storage undoes every write of an async operation that fails", async () => {
  expect(await valuesAfterFailure("storage", (storage, work) => storage.transaction(work))).toEqual([]);
});

// The trap: the core must never reach Drizzle's transaction() on this driver.
test("Drizzle's transaction keeps the writes of an async operation that fails", async () => {
  expect(await valuesAfterFailure("drizzle", (storage, work) => drizzle(storage).transaction(work))).toEqual(["before the await", "after the await"]);
});
