import { env } from "cloudflare:workers";
import { applyD1Migrations, runInDurableObject } from "cloudflare:test";
import type { D1Database, DurableObjectNamespace } from "@cloudflare/workers-types";
import { drizzle } from "drizzle-orm/d1";
import { expect, test } from "vitest";
import { listMembers, removeMember, setProductRoles, setRoles } from "../../src/core/members";
import type { Db } from "../../src/db/client";
import * as shared from "../../src/db/shared-sqlite-schema";
import { holdSpace } from "../../src/db/sqlite-members";
import { openSpaceDatabase } from "../../src/db/space-sqlite";
import { products, spaceInvites, spaceMembers, spaceRoles } from "../../src/db/space-sqlite-schema";

const { DB, MIGRATIONS, SPACE } = env as unknown as { DB: D1Database; MIGRATIONS: Parameters<typeof applyD1Migrations>[1]; SPACE: DurableObjectNamespace };

test("members of a space change in its object, with their names and the directory in D1", async () => {
  await applyD1Migrations(DB, MIGRATIONS);
  const d1 = drizzle(DB);
  await d1.insert(shared.spaces).values({ id: 1, name: "Acme" });
  for (const id of ["ana", "bia"]) {
    await d1.insert(shared.users).values({ id, name: id, email: `${id}@example.com`, githubLogin: id });
    await d1.insert(shared.spaceMembers).values({ spaceId: 1, userId: id });
  }
  await runInDurableObject(SPACE.get(SPACE.idFromName("members")), async (_instance, state) => {
    const own = await openSpaceDatabase(state.storage);
    Object.assign(own, { transaction: (work: (tx: unknown) => Promise<unknown>) => state.storage.transaction(() => work(own)) });
    const db = d1 as unknown as Db;
    holdSpace(db, own as unknown as Db);
    await own.insert(products).values({ name: "Shop", prefix: "SHOP" });
    await own.insert(spaceMembers).values([{ userId: "bia" }, { userId: "ana" }]);
    await own.insert(spaceRoles).values({ userId: "ana", role: "administers" });
    await own.insert(spaceInvites).values({ tokenHash: "h", roles: ["builds"], productIds: [1], email: "x@example.com", invitedBy: "bia" });
    const by = { login: "ana", userId: "ana" };
    const list = async () => (await listMembers(own as unknown as Db, 1, db)).map((m) => [m.login, m.roles.map((r) => r.role), m.products.map((p) => [p.id, p.roles.map((r) => r.role)])]);

    await setRoles(db, 1, { member: "bia", roles: ["writes"], shown: [], by });
    await setProductRoles(db, 1, { member: "bia", product: 1, roles: ["builds"], shown: null, by });
    expect(await list()).toEqual([["ana", ["administers"], []], ["bia", ["writes"], [[1, ["builds"]]]]]);
    // Who stops being in the product loses the open invites that give it.
    await setProductRoles(db, 1, { member: "bia", product: 1, roles: null, shown: ["builds"], by });
    expect((await own.select().from(spaceInvites))[0]!.email).toBeNull();

    await removeMember(db, 1, { member: "bia", by: "ana" });
    expect(await list()).toEqual([["ana", ["administers"], []]]);
  });
  expect((await d1.select().from(shared.spaceMembers)).map((m) => m.userId)).toEqual(["ana"]);
});
