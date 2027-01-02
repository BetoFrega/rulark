import { env } from "cloudflare:workers";
import { applyD1Migrations, runInDurableObject } from "cloudflare:test";
import type { D1Database, DurableObjectNamespace } from "@cloudflare/workers-types";
import { drizzle } from "drizzle-orm/d1";
import { expect, test } from "vitest";
import { listMembers, removeMember, setProductRoles, setRoles } from "../../src/core/members";
import { grantSpaces, reachedSpaces } from "../../src/core/agents";
import { setSpaceBlocked } from "../../src/core/blocks";
import { askDeletion, cancelDeletion, confirmDeletion } from "../../src/core/deletion";
import { SpaceFrozen } from "../../src/core/frozen";
import { SpaceBlocked } from "../../src/core/no-space";
import { acceptInvite, cancelInvite, INVITES_A_DAY, listInvites, makeInvite, readInvitation } from "../../src/core/invites";
import type { Db } from "../../src/db/client";
import * as shared from "../../src/db/shared-sqlite-schema";
import { holdSpace } from "../../src/db/held-space";
import { openSpaceDatabase } from "../../src/db/space-sqlite";
import { products, spaceInvites, spaceMembers, spaceRoles } from "../../src/db/space-sqlite-schema";

const { DB, MIGRATIONS, SPACE } = env as unknown as { DB: D1Database; MIGRATIONS: Parameters<typeof applyD1Migrations>[1]; SPACE: DurableObjectNamespace };

const heldIn = (db: Db, own: unknown) => ({ space: 1, own: own as Db, shared: db, refuseChanges: () => {}, after: () => {}, dropRepository: async () => {} });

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
    holdSpace(heldIn(db, own));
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

  // Who accepts an invite is in the space, and the directory leads there.
  await d1.insert(shared.users).values({ id: "caio", name: "Caio", email: "caio@example.com" });
  await runInDurableObject(SPACE.get(SPACE.idFromName("members")), async (_instance, state) => {
    const own = await openSpaceDatabase(state.storage);
    Object.assign(own, { transaction: (work: (tx: unknown) => Promise<unknown>) => state.storage.transaction(() => work(own)) });
    const db = drizzle(DB) as unknown as Db;
    holdSpace(heldIn(db, own));
    const { token } = await makeInvite(db, 1, { roles: ["builds"], products: null, email: null, by: "ana" });
    expect((await listInvites(own as unknown as Db, 1, db)).map((i) => [i.invitedBy, i.roles])).toEqual([["ana", ["builds"]]]);
    expect(await readInvitation(db, token, "caio")).toMatchObject({ space: "Acme", invitedBy: "ana", member: false, complete: false });
    expect(await acceptInvite(db, token, "caio")).toBe("Acme");
    expect((await readInvitation(db, token, "caio")).complete).toBe(true);
    await expect(readInvitation(db, token, "bia")).rejects.toThrow("no longer valid");

    // The daily limit counts in D1, across spaces.
    for (let made = 1; made < INVITES_A_DAY; made++) await makeInvite(db, 1, { roles: ["builds"], products: null, email: null, by: "ana" });
    await expect(makeInvite(db, 1, { roles: ["builds"], products: null, email: null, by: "ana" })).rejects.toThrow("that is the limit");
    const [open] = await listInvites(own as unknown as Db, 1, db);
    await cancelInvite(db, 1, { invite: open!.id, by: "ana" });
    expect(await listInvites(own as unknown as Db, 1, db)).toHaveLength(INVITES_A_DAY - 2);

    // An invite to more products than one statement takes, and roles given up close what was made with them.
    await own.insert(products).values(Array.from({ length: 7 }, (_, i) => ({ name: `P${i}`, prefix: `P${"ABCDEFG"[i]}` })));
    const wide = [2, 3, 4, 5, 6, 7, 8];
    await d1.insert(shared.users).values({ id: "davi", name: "davi", email: "davi@example.com" });
    await setRoles(db, 1, { member: "caio", roles: ["administers"], shown: ["builds"], by: { login: "ana", userId: "ana" } });
    const held = await makeInvite(db, 1, { roles: ["writes", "approves", "builds", "administers"], products: wide, email: null, by: "caio" });
    expect(await acceptInvite(db, held.token, "davi")).toBe("Acme");
    expect((await listMembers(own as unknown as Db, 1, db)).find((m) => m.userId === "davi")!.products).toHaveLength(7);
    const theirs = await makeInvite(db, 1, { roles: ["writes"], products: [2], email: "x@example.com", by: "caio" });
    await setRoles(db, 1, { member: "caio", roles: [], shown: ["administers"], by: { login: "ana", userId: "ana" } });
    await expect(readInvitation(db, theirs.token, "eva")).rejects.toThrow("no longer valid");
    await expect(removeMember(db, 2, { member: "davi", by: "ana" })).rejects.toThrow("not the one");

    // Agents reach the ticked spaces that the directory says the person is in.
    await d1.insert(shared.oauthClients).values({ id: "c", clientId: "agent", redirectUris: "[]" });
    await grantSpaces(db, "ana", "agent", [1]);
    expect(await reachedSpaces(db, "ana", "agent")).toEqual([1]);

    const asked = await askDeletion(db, 1, { kind: "schedule", by: "ana" });
    const { deletesAt } = await confirmDeletion(db, asked.token, "ana");
    expect(deletesAt!.getTime()).toBeGreaterThan(Date.now());
    await expect(makeInvite(db, 1, { roles: ["builds"], products: null, email: null, by: "ana" })).rejects.toBeInstanceOf(SpaceFrozen);
    await cancelDeletion(db, 1, "ana");
    expect((await d1.select().from(shared.spaces))[0]).toMatchObject({ deletesAt: null, deletionCanceledBy: "ana" });
    await setSpaceBlocked(db, "1", true);
    await expect(removeMember(db, 1, { member: "caio", by: "ana" })).rejects.toBeInstanceOf(SpaceBlocked);
  });
  expect((await d1.select().from(shared.spaceMembers)).map((m) => m.userId).sort()).toEqual(["ana", "caio", "davi"]);
});
