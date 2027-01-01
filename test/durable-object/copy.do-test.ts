import { env } from "cloudflare:workers";
import { applyD1Migrations, runInDurableObject } from "cloudflare:test";
import type { D1Database, DurableObjectNamespace } from "@cloudflare/workers-types";
import { eq, getTableName, is, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { SQLiteTable } from "drizzle-orm/sqlite-core";
import { expect, test } from "vitest";
import { cloudTables } from "../../src/cloud/copy";
import { emails, waitlist } from "../../src/cloud/schema";
import * as cloudLite from "../../src/cloud/sqlite-schema";
import { makeInvite } from "../../src/core/invites";
import { connectRepository } from "../../src/core/products";
import { inSpace } from "../../src/core/spaces";
import * as pg from "../../src/db/schema";
import * as lite from "../../src/db/shared-sqlite-schema";
import * as space from "../../src/db/space-schema";
import { openSpaceDatabase } from "../../src/db/space-sqlite";
import * as spaceLite from "../../src/db/space-sqlite-schema";
import { differences, membersOfSpace, ofSpace, readTables, sharedTables, sourcesOf, type Table, write } from "../../src/migration/copy";
import { shop } from "../ci";
import { createRule } from "../core";
import { approvePending, newSpace, withTestDb } from "../db";

const { DB, MIGRATIONS, SPACE } = env as unknown as { DB: D1Database; MIGRATIONS: Parameters<typeof applyD1Migrations>[1]; SPACE: DurableObjectNamespace };

const targets = (pairs: [unknown, SQLiteTable][]) => pairs.map(([, to]) => getTableName(to)).sort();
const exported = (...modules: object[]) => modules.flatMap((m) => Object.values(m).filter((v) => is(v, SQLiteTable))).map((t) => getTableName(t as SQLiteTable)).sort();

test("every SQLite table is copied", () => {
  expect(targets([...sharedTables, ...cloudTables])).toEqual(exported(lite, cloudLite));
  expect(targets([...ofSpace, ...membersOfSpace])).toEqual(exported(spaceLite));
});

// A row in every table of PostgreSQL that the copy reads.
async function seed(db: Awaited<ReturnType<typeof withTestDb>>["db"]) {
  const at = new Date();
  // Nobody is their owner, so withTestDb leaves them.
  await db.execute(sql`truncate jwks, oauth_resources, oauth_client_assertions cascade`);
  await db.insert(pg.users).values({ id: "beto", name: "Beto", email: "beto@example.com" });
  await db.insert(pg.sessions).values({ id: "s", token: "t", userId: "beto", expiresAt: at, updatedAt: at });
  await db.insert(pg.accounts).values({ id: "a", accountId: "1", providerId: "github", userId: "beto", updatedAt: at });
  // More rows than one statement takes.
  await db.insert(pg.verifications).values(Array.from({ length: 40 }, (_, i) => ({ id: `v${i}`, identifier: "i", value: "v", expiresAt: at })));
  await db.insert(pg.jwks).values({ id: "k", publicKey: "p", privateKey: "s", createdAt: at });
  await db.insert(pg.oauthClients).values({ id: "c", clientId: "agent", redirectUris: ["http://localhost/cb"], scopes: [], metadata: { a: 1 }, createdAt: at });
  await db.insert(pg.oauthResources).values({ id: "r", identifier: "mcp", name: "MCP" });
  await db.insert(pg.oauthClientResources).values({ id: "cr", clientId: "agent", resourceId: "mcp" });
  await db.insert(pg.oauthRefreshTokens).values({ id: "rt", token: "rt", clientId: "agent", userId: "beto", scopes: ["offline_access"] });
  await db.insert(pg.oauthAccessTokens).values({ id: "at", token: "at", clientId: "agent", userId: "beto", refreshId: "rt", scopes: ["offline_access"] });
  await db.insert(pg.oauthConsents).values({ id: "co", clientId: "agent", userId: "beto", scopes: ["offline_access"] });
  await db.insert(pg.oauthClientAssertions).values({ id: "as", expiresAt: at });
  await db.insert(pg.spaceMembers).values({ spaceId: 1, userId: "beto" });
  await db.insert(pg.spaceRoles).values({ spaceId: 1, userId: "beto", role: "administers" });
  await db.insert(pg.agentSpaces).values({ userId: "beto", clientId: "agent", spaceId: 1 });
  await db.insert(pg.spaceDeletionLinks).values({ tokenHash: "h", spaceId: 1, userId: "beto", kind: "schedule" });
  await db.insert(emails).values({ githubId: "1", confirmed: "beto@example.com" });
  await db.insert(waitlist).values({ githubId: "2", githubLogin: "new", linkCode: "code" });
  await connectRepository(db, "SHOP", { repository: shop.name, by: "Beto" });
  const source = await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Paid once.", examples: ["a"] });
  await approvePending(db, source.id);
  // A derived Rule, and enough Rules after it to fill more than one statement.
  await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Refunded once.", examples: [], derivedFrom: source.id });
  for (let i = 0; i < 8; i++) await createRule(db, { product: "SHOP", area: "Checkout", sentence: `Rule ${i}.`, examples: [] });
  await inSpace(db, 1, async (tx) => {
    const productId = (await tx.select().from(space.products))[0]!.id;
    const { id: versionId, ruleId } = (await tx.select().from(space.ruleVersions))[0]!;
    await tx.insert(space.formerPrefixes).values({ prefix: "OLD", productId });
    // Encrypted examples are one string.
    await tx.insert(space.ruleVersions).values({ ruleId, number: 2, sentence: "Two.", examples: "sealed" });
    await tx.insert(space.approvalWithdrawals).values({ versionId, withdrawnBy: "Beto", reason: "Wrong." });
    await tx.insert(space.versionQuestions).values({ versionId, askedBy: "Beto", reason: "Is it?" });
    await tx.insert(space.ruleMoves).values({ ruleId, to: "icebox", movedBy: "Beto", reason: "Later." });
    await tx.insert(space.deltaTakes).values({ ruleId, toVersion: 1, takenBy: "Beto" });
    await tx.insert(space.statusEvidence).values({ productId, repositoryId: 1, repository: shop.name, runId: 2, kind: "tests", sequence: 3, content: { kind: "tests", versions: [] } });
    // PostgreSQL now reads the source after the Rule derived from it.
    await tx.update(space.rules).set({ area: "Checkout" }).where(eq(space.rules.id, ruleId));
    // A Rule deleted leaves its id used.
    const [gone] = await tx.insert(space.rules).values({ productId, number: 98, area: "Cart" }).returning();
    await tx.delete(space.rules).where(eq(space.rules.id, gone!.id));
  });
  await db.insert(pg.productMembers).values({ spaceId: 1, userId: "beto", productId: 1 }).onConflictDoNothing();
  const [product] = await db.select().from(pg.productMembers);
  await db.insert(pg.productRoles).values({ spaceId: 1, userId: "beto", productId: product!.productId, role: "writes", givenBy: "beto" });
  await makeInvite(db, 1, { roles: ["builds"], products: null, email: null, by: "beto" });
}

const empty = (tables: Table[]) => tables.filter((t) => t.rows.length === 0).map((t) => getTableName(t.to));

test("a copy of PostgreSQL into D1 and each space's object holds the same rows", async () => {
  const { db, close } = await withTestDb();
  try {
    await seed(db);
    await newSpace(db, "Globex", "ana");

    await applyD1Migrations(DB as never, MIGRATIONS);
    const d1 = drizzle(DB, { schema: lite });
    const shared = await readTables(db, [...sharedTables, ...cloudTables].map((pair) => ({ pair })));
    expect(empty(shared)).toEqual([]);
    const batch = (statements: () => PromiseLike<unknown>[]) => d1.batch(statements() as never);
    expect(await write(d1, shared, batch)).toBe(true);
    expect(await differences(d1, shared)).toEqual([]);
    expect(await write(d1, shared, batch)).toBe(false);
    const [client] = await d1.select().from(lite.oauthClients);
    expect(client!.redirectUris).toBe('["http://localhost/cb"]');
    await d1.update(lite.users).set({ name: "Other" }).where(eq(lite.users.id, "beto"));
    await d1.run(sql`delete from sqlite_sequence where name = 'spaces'`);
    expect(await differences(d1, shared)).toEqual([expect.stringMatching(/^users: /), expect.stringMatching(/^spaces: the next id/)]);

    for (const { id } of await d1.select({ id: lite.spaces.id }).from(lite.spaces)) {
      const tables = await readTables(db, sourcesOf(id));
      if (id === 1) expect(empty(tables)).toEqual([]);
      await runInDurableObject(SPACE.get(SPACE.idFromName(`copy-${id}`)), async (_instance, state) => {
        const target = await openSpaceDatabase(state.storage);
        await write(target, tables, async (statements) => {
          for (const statement of statements()) await statement;
        });
        expect(await differences(target, tables)).toEqual([]);
        if (id !== 1) return;
        // A read that missed rows fails the check, though the copy holds all that was read.
        const short = tables.map((t) => (t.to === spaceLite.ruleMoves ? { ...t, counted: t.counted + 1 } : t));
        expect(await differences(target, short)).toEqual([expect.stringMatching(/^rule_moves: /)]);
        const [next] = await target.insert(spaceLite.rules).values({ productId: tables.find((t) => t.to === spaceLite.products)!.rows[0]!.id as number, number: 99, area: "Cart" }).returning();
        expect(next!.id).toBe(tables.find((t) => t.to === spaceLite.rules)!.lastId! + 1);
      });
    }
  } finally {
    await close();
  }
});
