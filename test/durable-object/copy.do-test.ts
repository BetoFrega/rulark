import { env } from "cloudflare:workers";
import { applyD1Migrations, runInDurableObject } from "cloudflare:test";
import type { D1Database, DurableObjectNamespace } from "@cloudflare/workers-types";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { expect, test } from "vitest";
import { cloudTables } from "../../src/cloud/copy";
import { emails } from "../../src/cloud/schema";
import { makeInvite } from "../../src/core/invites";
import { registerProduct } from "../../src/core/products";
import { oauthClients, spaceMembers, spaceRoles, users } from "../../src/db/schema";
import * as lite from "../../src/db/shared-sqlite-schema";
import { openSpaceDatabase } from "../../src/db/space-sqlite";
import { rules, ruleVersions } from "../../src/db/space-sqlite-schema";
import { differences, readShared, readSpace, sharedTables, write } from "../../src/migration/copy";
import { createRule } from "../core";
import { approvePending, inReadableSpace, newSpace, withTestDb } from "../db";

const { DB, MIGRATIONS, SPACE } = env as unknown as { DB: D1Database; MIGRATIONS: Parameters<typeof applyD1Migrations>[1]; SPACE: DurableObjectNamespace };

test("a copy of PostgreSQL into D1 and each space's object holds the same rows", async () => {
  const { db, close } = await withTestDb();
  try {
    await db.insert(users).values({ id: "beto", name: "Beto", email: "beto@example.com" });
    await db.insert(spaceMembers).values({ spaceId: 1, userId: "beto" });
    await db.insert(spaceRoles).values({ spaceId: 1, userId: "beto", role: "administers" });
    await makeInvite(db, 1, { roles: ["builds"], products: null, email: null, by: "beto" });
    await db.insert(oauthClients).values({ id: "c", clientId: "agent", redirectUris: ["http://localhost/cb"], scopes: [], metadata: { a: 1 }, createdAt: new Date() });
    await db.insert(emails).values({ githubId: "1", confirmed: "beto@example.com" });
    await approvePending(db, (await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Paid once.", examples: ["a"] })).id);
    const globex = await newSpace(db, "Globex", "ana");
    await inReadableSpace(db, globex.id, async (tx) => registerProduct(tx, { name: "Mail", prefix: "MAIL" }));

    await applyD1Migrations(DB as never, MIGRATIONS);
    const d1 = drizzle(DB, { schema: lite });
    const shared = await readShared(db, [...sharedTables, ...cloudTables]);
    await write(d1, shared);
    expect(await differences(d1, shared)).toEqual([]);
    await expect(write(d1, shared)).rejects.toThrow("already has rows");
    const [client] = await d1.select().from(lite.oauthClients);
    expect(client!.redirectUris).toBe('["http://localhost/cb"]');
    await d1.update(lite.users).set({ name: "Other" }).where(eq(lite.users.id, "beto"));
    expect(await differences(d1, shared)).toEqual(["users: 2 rows in PostgreSQL, 2 in SQLite"]);

    for (const id of [1, globex.id]) {
      const tables = await readSpace(db, id);
      await runInDurableObject(SPACE.get(SPACE.idFromName(`copy-${id}`)), async (_instance, state) => {
        const target = await openSpaceDatabase(state.storage);
        await write(target, tables);
        expect(await differences(target, tables)).toEqual([]);
        if (id !== 1) return;
        expect(await target.select({ sentence: ruleVersions.sentence, examples: ruleVersions.examples }).from(ruleVersions)).toEqual([{ sentence: "Paid once.", examples: ["a"] }]);
        const [next] = await target.insert(rules).values({ productId: tables[0]!.rows[0]!.id as number, number: 99, area: "Cart" }).returning();
        expect(next!.id).toBe(tables.find((t) => t.to === rules)!.lastId! + 1);
      });
    }
  } finally {
    await close();
  }
});
