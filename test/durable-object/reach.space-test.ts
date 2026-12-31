import { env } from "cloudflare:workers";
import { applyD1Migrations, runInDurableObject } from "cloudflare:test";
import type { DurableObjectStub } from "@cloudflare/workers-types";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { beforeEach, describe, expect, test } from "vitest";
import { d1ReachesOf, d1Store, eraseAddressesInObjects, eraseInItsObject, saveEvidenceInD1 } from "../../src/d1-spaces";
import * as shared from "../../src/db/shared-sqlite-schema";
import { personalData } from "../../src/core/account";
import { askAccountDeletion } from "../../src/core/account-deletion";
import { eraseDueSpaces } from "../../src/core/deletion";
import { eraseExpiredRecords } from "../../src/core/expired-records";
import { SpaceFrozen } from "../../src/core/frozen";
import { SpaceFull } from "../../src/core/invites";
import { InvalidMember } from "../../src/core/members";
import { SpaceBlocked } from "../../src/core/no-space";
import { InvalidProduct } from "../../src/core/products";
import { NotInSpace } from "../../src/core/reach";
import { MissingRole, roles } from "../../src/core/roles";
import { NothingToApprove } from "../../src/core/rules";
import type { Db } from "../../src/db/client";
import type { SpaceEnv } from "../../src/space-object";

const bindings = env as unknown as SpaceEnv & { MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
const d1 = drizzle(bindings.DB);

let people = 0;
// A person nobody else has, signed in.
async function someone(preferred?: number) {
  const id = `person-${++people}`;
  await d1.insert(shared.users).values({ id, name: id, email: `${id}@example.com`, githubLogin: id });
  const as = (chosen = preferred) => d1ReachesOf(bindings, { login: id, userId: id }, { preferred: chosen })("web");
  return { id, as, reach: as() };
}

let prefixes = 0;
// A prefix that no other test takes.
const freshPrefix = () => `P${String.fromCharCode(65 + Math.floor(++prefixes / 26), 65 + (prefixes % 26))}`;

async function spaceWithProduct() {
  const ana = await someone();
  const space = await ana.reach.spaces.create("Acme");
  const prefix = freshPrefix();
  await ana.reach.in(space)((s) => s.registerProduct({ name: "Shop", prefix }));
  return { ana, space, prefix };
}

const evidence = (prefix: string, repository: string, repositoryId: number) =>
  saveEvidenceInD1(bindings)(prefix, { repository, repositoryId, runId: 1 }, { pullRequests: [], deployment: null });

const freeze = (space: number, deletesAt: Date) => d1.update(shared.spaces).set({ deletesAt }).where(eq(shared.spaces.id, space));

beforeEach(() => applyD1Migrations(bindings.DB, bindings.MIGRATIONS));

describe("a person reaches their spaces in Durable Objects", () => {
  test("a product leads to its space, and what is written there is encrypted", async () => {
    const { ana, space, prefix } = await spaceWithProduct();
    await ana.reach.spaces.create("Globex");
    const { id } = await ana.reach.at(prefix)((s) => s.createRule({ product: prefix, area: "Cart", sentence: "Zanzibar." }));
    expect(id).toBe(`${prefix}-001`);
    const { space: found, records, roles: own } = await ana.as(undefined).at(prefix)((s) => s.overview());
    expect(found).toEqual({ id: space, name: "Acme", deletesAt: null });
    expect(records[0]!.rule.pending!.createdAt).toBeInstanceOf(Date);
    expect([...own.space].sort()).toEqual([...roles].sort());
    const stub = bindings.SPACE.getByName(String(space)) as unknown as DurableObjectStub;
    const stored = await runInDurableObject(stub, (_object, state) => state.storage.sql.exec("select sentence from rule_versions").toArray());
    expect(JSON.stringify(stored)).toMatch(/enc:1:/);
    expect(JSON.stringify(stored)).not.toContain("Zanzibar");
  });

  test("refusals keep their class and what they say to correct", async () => {
    const { ana, prefix } = await spaceWithProduct();
    const bia = await someone();
    const globex = await bia.reach.spaces.create("Globex");
    const taken = await bia.reach.own((s) => s.registerProduct({ name: "Mail", prefix })).catch((e: unknown) => e);
    expect(taken).toBeInstanceOf(InvalidProduct);
    expect(taken).toMatchObject({ field: "prefix", message: `The prefix ${prefix} is taken. Choose another one.` });
    // The refused product was not kept.
    expect(await bia.reach.own((s) => s.listProducts())).toEqual([]);
    const { id, pending } = await ana.reach.at(prefix)((s) => s.createRule({ product: prefix, area: "Cart", sentence: "Paid once." }));
    await ana.reach.at(prefix)((s) => s.approveRule(id, pending!));
    const nothing = await ana.reach.at(prefix)((s) => s.approveRule(id, pending!)).catch((e: unknown) => e);
    expect(nothing).toBeInstanceOf(NothingToApprove);
    expect(nothing).toMatchObject({ ruleId: id });
    await expect(ana.reach.in(globex)((s) => s.whichSpace())).rejects.toBeInstanceOf(NotInSpace);
  });

  test("an invite puts a person in, up to the limit of the space, with the roles it gives", async () => {
    const { ana, space, prefix } = await spaceWithProduct();
    const invite = async () => (await ana.reach.members.invite(space, { roles: ["writes"], products: null, email: null })).token;
    const [bia, caio, davi] = [await someone(), await someone(), await someone()];
    expect(await bia.reach.invitation(await invite()).accept()).toBe("Acme");
    await expect(bia.reach.at(prefix)((s) => s.setPriority(`${prefix}-001`, "high"))).rejects.toBeInstanceOf(MissingRole);
    // Two people take the last place at once: one of them gets it.
    const links = [await invite(), await invite()];
    const joined = await Promise.allSettled([caio.reach.invitation(links[0]!).accept(), davi.reach.invitation(links[1]!).accept()]);
    expect(joined.map((j) => j.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((joined.find((j) => j.status === "rejected") as PromiseRejectedResult).reason).toBeInstanceOf(SpaceFull);
    expect((await ana.reach.members.list(space)).people).toMatchObject({ count: 3 });
  });

  test("two administrators cannot remove each other at once", async () => {
    const { ana, space } = await spaceWithProduct();
    const bia = await someone();
    const { token } = await ana.reach.members.invite(space, { roles: ["administers"], products: null, email: null });
    await bia.reach.invitation(token).accept();
    const removed = await Promise.allSettled([ana.reach.members.remove(space, bia.id), bia.reach.members.remove(space, ana.id)]);
    expect(removed.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
  });

  test("the space, not the directory, says who is in it", async () => {
    const { ana, space, prefix } = await spaceWithProduct();
    const bia = await someone();
    const own = await bia.reach.spaces.create("Globex");
    await d1.insert(shared.spaceMembers).values({ spaceId: space, userId: bia.id });
    // Bia is sent to their own space, as anyone who does not see the product, and the directory forgets the other one.
    expect((await bia.reach.at(prefix)((s) => s.whichSpace())).id).toBe(own);
    expect((await bia.reach.spaces.list()).map((s) => s.id)).toEqual([own]);
    expect((await ana.reach.spaces.list()).map((s) => s.id)).toEqual([space]);
  });

  test("a person who does not see a restricted product gets the answer of a product nobody has", async () => {
    const { ana, space, prefix } = await spaceWithProduct();
    await ana.reach.at(prefix)((s) => s.restrictProduct(prefix, true));
    const bia = await someone();
    const { token } = await ana.reach.members.invite(space, { roles: [], products: null, email: null });
    await bia.reach.invitation(token).accept();
    const refusal = (named: string) => bia.reach.at(named)((s) => s.findProduct(named)).catch((e: Error) => e.message.replace(named, ""));
    expect(await refusal(prefix)).toBe(await refusal("NOBODY"));
    await ana.reach.members.setProductRoles(space, bia.id, prefix, { roles: ["builds"], shown: null });
    expect(await bia.reach.at(prefix)((s) => s.overview())).toMatchObject({ products: [{ prefix }], roles: { products: new Map([[prefix, new Set(["builds"])]]) } });
  });
});

describe("a space that is blocked or being deleted", () => {
  test("blocked, nobody gets in", async () => {
    const { ana, space } = await spaceWithProduct();
    await d1.update(shared.spaces).set({ blockedAt: new Date() }).where(eq(shared.spaces.id, space));
    await expect(ana.reach.own((s) => s.listProducts())).rejects.toBeInstanceOf(SpaceBlocked);
  });

  test("frozen from the confirmation to the cancellation: it is read, and no action changes it (RULARK-055)", async () => {
    const { ana, space, prefix } = await spaceWithProduct();
    const { token } = await ana.reach.deletion.ask(space, { kind: "schedule" });
    expect(await ana.reach.deletion.read(token)).toMatchObject({ space, kind: "schedule" });
    expect((await ana.reach.deletion.confirm(token)).deletesAt).toBeInstanceOf(Date);
    await expect(ana.reach.at(prefix)((s) => s.createRule({ product: prefix, area: "Cart", sentence: "Late." }))).rejects.toBeInstanceOf(SpaceFrozen);
    const late = freshPrefix();
    await expect(ana.reach.in(space)((s) => s.registerProduct({ name: "Late", prefix: late }))).rejects.toBeInstanceOf(SpaceFrozen);
    expect(await d1.select().from(shared.spacePrefixes).where(eq(shared.spacePrefixes.prefix, late))).toEqual([]);
    expect((await ana.reach.in(space)((s) => s.overview())).records).toEqual([]);

    await ana.reach.deletion.cancel(space);
    await ana.reach.at(prefix)((s) => s.createRule({ product: prefix, area: "Cart", sentence: "In time." }));
    expect((await ana.reach.members.list(space)).canceled).toMatchObject({ by: ana.id });
  });

  test("a request that read the space before the confirmation still changes nothing", async () => {
    const { ana, space, prefix } = await spaceWithProduct();
    const { token } = await ana.reach.deletion.ask(space, { kind: "schedule" });
    await ana.reach.deletion.confirm(token);
    const stale = { id: space, name: "Acme", textKey: null, blocked: false, deletesAt: null };
    const [{ textKey }] = (await d1.select({ textKey: shared.spaces.textKey }).from(shared.spaces).where(eq(shared.spaces.id, space))) as [{ textKey: string }];
    const outcome = await bindings.SPACE.getByName(String(space)).enter({ ...stale, textKey }, { login: ana.id, userId: ana.id }, "web", "act", [undefined, { name: "changeProduct", args: [prefix, { name: "Late" }] }]);
    expect(outcome).toMatchObject({ refusal: { kind: "SpaceFrozen" } });
  });

  test("erased when due, and only then; its prefixes stay reserved (RULARK-058)", async () => {
    const { ana, space, prefix } = await spaceWithProduct();
    const object = bindings.SPACE.getByName(String(space));
    await freeze(space, new Date(Date.now() + 60_000));
    await expect((async () => object.erase())()).rejects.toThrow("not due");
    await freeze(space, new Date(Date.now() - 1000));
    await object.erase();
    expect(await ana.reach.spaces.list()).toEqual([]);
    expect(await d1.select().from(shared.spacePrefixes).where(eq(shared.spacePrefixes.prefix, prefix))).toEqual([{ prefix, spaceId: null }]);
    const tables = await runInDurableObject(object as unknown as DurableObjectStub, (_object, state) => state.storage.sql.exec("select name from sqlite_master where name = 'products'").toArray());
    expect(tables).toEqual([]);
    await ana.reach.spaces.create("Globex");
    await expect(ana.reach.own((s) => s.registerProduct({ name: "Shop", prefix }))).rejects.toThrow("is taken");
  });

  test("deleting now erases it at once", async () => {
    const { ana, space } = await spaceWithProduct();
    await ana.reach.deletion.confirm((await ana.reach.deletion.ask(space, { kind: "schedule" })).token);
    const { token } = await ana.reach.deletion.ask(space, { kind: "now", typedName: "Acme" });
    const confirmed = await ana.reach.deletion.confirm(token);
    expect([confirmed.deletesAt, confirmed.failure]).toEqual([null, undefined]);
    expect(await ana.reach.spaces.list()).toEqual([]);
  });
});

describe("the repository of a product", () => {
  test("typed in two spaces, it stays with the one whose CI proves it", async () => {
    const [a, b] = [await spaceWithProduct(), await spaceWithProduct()];
    for (const { ana, prefix } of [a, b]) await ana.reach.at(prefix)((s) => s.connectRepository(prefix, "Acme/Shop"));
    expect(await evidence("NOBODY", "acme/shop", 7)).toBeUndefined();
    expect(await evidence(a.prefix, "acme/shop", 7)).toEqual([]);
    const connected = async ({ ana, prefix }: typeof a) => (await ana.reach.at(prefix)((s) => s.listProducts()))[0]!.repository?.name;
    expect([await connected(a), await connected(b)]).toEqual(["acme/shop", undefined]);
    await expect(b.ana.reach.at(b.prefix)((s) => s.connectRepository(b.prefix, "acme/shop"))).rejects.toMatchObject({ field: "repository" });
    expect(await connected(b)).toBeUndefined();

    // Renamed on GitHub, it is still the same one.
    await b.ana.reach.at(b.prefix)((s) => s.connectRepository(b.prefix, "acme/store"));
    await expect(evidence(b.prefix, "acme/store", 7)).rejects.toBeInstanceOf(InvalidProduct);

    await a.ana.reach.at(a.prefix)((s) => s.disconnectRepository(a.prefix));
    expect(await evidence(b.prefix, "acme/store", 7)).toEqual([]);
  });

  test("a refused run of a blocked space claims nothing, and what a stopped run left is finished by the next", async () => {
    const [a, b] = [await spaceWithProduct(), await spaceWithProduct()];
    for (const { ana, prefix } of [a, b]) await ana.reach.at(prefix)((s) => s.connectRepository(prefix, "acme/site"));
    const connected = async () => (await b.ana.reach.at(b.prefix)((s) => s.listProducts()))[0]!.repository?.name;
    const block = (blockedAt: Date | null) => d1.update(shared.spaces).set({ blockedAt }).where(eq(shared.spaces.id, a.space));
    await block(new Date());
    await expect(evidence(a.prefix, "acme/site", 9)).rejects.toBeInstanceOf(SpaceBlocked);
    expect(await d1.select({ githubId: shared.spaceRepositories.githubId }).from(shared.spaceRepositories).where(eq(shared.spaceRepositories.name, "acme/site"))).toEqual([{ githubId: null }, { githubId: null }]);
    await block(null);

    await d1.run(sql`create trigger trouble before delete on space_repositories begin select raise(abort, 'd1 trouble'); end`);
    await expect(evidence(a.prefix, "acme/site", 9)).rejects.toThrow("d1 trouble");
    await d1.run(sql`drop trigger trouble`);
    expect(await evidence(a.prefix, "acme/site", 9)).toEqual([]);
    expect(await connected()).toBeUndefined();
    expect(await d1.select({ space: shared.spaceRepositories.spaceId }).from(shared.spaceRepositories).where(eq(shared.spaceRepositories.name, "acme/site"))).toEqual([{ space: a.space }]);
  });

  test("a second product of the space keeps the proof when the first disconnects", async () => {
    const [a, b] = [await spaceWithProduct(), await spaceWithProduct()];
    const second = freshPrefix();
    await a.ana.reach.own((s) => s.registerProduct({ name: "Mail", prefix: second }));
    await a.ana.reach.own((s) => s.connectRepository(a.prefix, "globex/mono"));
    await evidence(a.prefix, "globex/mono", 8);
    await a.ana.reach.own((s) => s.connectRepository(second, "globex/mono"));
    await a.ana.reach.own((s) => s.disconnectRepository(a.prefix));
    await expect(b.ana.reach.own((s) => s.connectRepository(b.prefix, "globex/mono"))).rejects.toBeInstanceOf(InvalidProduct);
  });
});

test("a failure of D1 tells what happened without the values of the query, and the space goes on", async () => {
  const { ana, space } = await spaceWithProduct();
  await d1.run(sql`create trigger trouble before update on spaces when new.name = 'Secret' begin select raise(abort, 'd1 trouble'); end`);
  const failure = (await ana.reach.spaces.rename(space, "Secret").catch((e: unknown) => e)) as Error;
  expect(failure.message).toContain("d1 trouble");
  expect(failure.message).not.toContain("Secret");
  await d1.run(sql`drop trigger trouble`);

  // Erasing stops halfway: the person is told that it waits, and the next run finishes it.
  await ana.reach.deletion.confirm((await ana.reach.deletion.ask(space, { kind: "schedule" })).token);
  const { token } = await ana.reach.deletion.ask(space, { kind: "now", typedName: "Acme" });
  await d1.run(sql`create trigger trouble before delete on spaces begin select raise(abort, 'd1 trouble'); end`);
  expect(((await ana.reach.deletion.confirm(token)).failure as Error).message).toContain("d1 trouble");
  await d1.run(sql`drop trigger trouble`);
  await bindings.SPACE.getByName(String(space)).erase();
  expect(await ana.reach.spaces.list()).toEqual([]);
});

test("without sign-in, only the first space is reached", async () => {
  const { space } = await spaceWithProduct();
  const local = d1ReachesOf(bindings, { login: "local user", userId: null })("web");
  await expect(local.spaces.rename(space + 1, "Late")).rejects.toBeInstanceOf(NotInSpace);
  await expect(local.in(space + 1)((s) => s.whichSpace())).rejects.toBeInstanceOf(NotInSpace);
});

test("nobody creates a space without signing in", async () => {
  await expect(d1ReachesOf(bindings, { login: "local user", userId: null })("web").spaces.create("Acme")).rejects.toBeInstanceOf(InvalidMember);
});

test("a person takes with them what they did in each space (RULARK-219)", async () => {
  const { ana, prefix } = await spaceWithProduct();
  const globex = await ana.reach.spaces.create("Globex");
  await d1.update(shared.spaces).set({ blockedAt: new Date() }).where(eq(shared.spaces.id, globex));
  const { id } = await ana.reach.at(prefix)((s) => s.createRule({ product: prefix, area: "Cart", sentence: "Paid once." }));
  // A space that the person is not in, which the directory still lists.
  await d1.insert(shared.spaceMembers).values({ spaceId: (await spaceWithProduct()).space, userId: ana.id });
  const data = await personalData(d1 as unknown as Db, ana.reach, { login: ana.id, userId: ana.id });
  expect(data.profile).toMatchObject({ email: `${ana.id}@example.com` });
  expect(data.spaces).toHaveLength(2);
  expect(data.spaces).toMatchObject([{ space: "Acme", activity: [{ rule: id, action: "wrote a version" }] }, { space: "Globex", blocked: true }]);
});

describe("deleting an account (RULARK-218 v2)", () => {
  const { accounts } = d1Store(bindings).store;
  const ask = async (userId: string) => (await askAccountDeletion(d1 as unknown as Db, accounts.standingIn, userId)).token;
  const kept = async (userId: string) => (await d1.select().from(shared.users).where(eq(shared.users.id, userId))).length === 1;
  const inObject = (space: number, query: string) =>
    runInDurableObject(bindings.SPACE.getByName(String(space)) as unknown as DurableObjectStub, (_object, state) => state.storage.sql.exec(query).toArray());
  // A space of someone else, with this person in it.
  async function joinedBy(person: Awaited<ReturnType<typeof someone>>, given: ("administers" | "writes")[]) {
    const made = await spaceWithProduct();
    const { token } = await made.ana.reach.members.invite(made.space, { roles: given, products: null, email: null });
    await person.reach.invitation(token).accept();
    return made;
  }

  // before: runs in place of each batch that D1 is asked for, and may run it.
  function accountsWhere(before: (batch: () => Promise<unknown>) => Promise<unknown>) {
    const DB = new Proxy(bindings.DB, {
      get: (target, name) => {
        if (name === "batch") return (statements: Parameters<typeof target.batch>[0]) => before(() => target.batch(statements));
        const value = Reflect.get(target, name) as unknown;
        return typeof value === "function" ? (value as () => unknown).bind(target) : value;
      },
    });
    return d1Store({ ...bindings, DB }).store.accounts;
  }

  test("a space joined during the deletion forgets the person too", async () => {
    const bruno = await someone();
    const { ana, space } = await spaceWithProduct();
    const { token } = await ana.reach.members.invite(space, { roles: [], products: null, email: null });
    let joins = 0;
    const joining = accountsWhere(async (batch) => {
      if (joins++ === 0) await bruno.reach.invitation(token).accept();
      return batch();
    });
    await joining.erase(await ask(bruno.id), bruno.id);
    expect(joins).toBe(2);
    expect(await kept(bruno.id)).toBe(false);
    expect(await inObject(space, "select user_id from space_members")).toEqual([{ user_id: ana.id }]);
  });

  test("every space forgets the person, a frozen one too, and what they did keeps their login", async () => {
    const bruno = await someone();
    const acme = await joinedBy(bruno, ["administers", "writes"]);
    const frozen = await joinedBy(bruno, []);
    const stranger = await spaceWithProduct();
    const { id } = await bruno.reach.at(acme.prefix)((s) => s.createRule({ product: acme.prefix, area: "Cart", sentence: "Kept." }));
    await bruno.reach.members.invite(acme.space, { roles: [], products: null, email: "caio@example.com" });
    await stranger.ana.reach.members.invite(stranger.space, { roles: [], products: null, email: bruno.id.toUpperCase() + "@example.com" });
    await stranger.ana.reach.members.invite(stranger.space, { roles: [], products: null, email: "davi@example.com" });
    await freeze(frozen.space, new Date(Date.now() + 86_400_000));

    // An authorization code of an agent, not yet exchanged.
    await d1.insert(shared.verifications).values({ id: bruno.id, identifier: bruno.id, value: JSON.stringify({ userId: bruno.id }), expiresAt: new Date(Date.now() + 60_000) });

    await accounts.erase(await ask(bruno.id), bruno.id);

    expect(await d1.select().from(shared.verifications).where(eq(shared.verifications.id, bruno.id))).toEqual([]);
    expect(await kept(bruno.id)).toBe(false);
    for (const { ana, space } of [acme, frozen]) expect(await inObject(space, "select user_id from space_members")).toEqual([{ user_id: ana.id }]);
    expect(await inObject(acme.space, "select * from space_invites where email is not null")).toEqual([]);
    expect(await inObject(stranger.space, "select email, closed_at is null as open from space_invites order by id")).toEqual([{ email: null, open: 0 }, { email: "davi@example.com", open: 1 }]);
    const rule = await acme.ana.reach.at(acme.prefix)((s) => s.getRule(id));
    expect(JSON.stringify(rule)).toContain(bruno.id);
  });

  test("a space whose only administrator is the person keeps the account whole", async () => {
    const { ana, space } = await spaceWithProduct();
    await expect(ask(ana.id)).rejects.toBeInstanceOf(InvalidMember);
    // The other administrator leaves between the request and the confirmation.
    const bia = await someone();
    const { token } = await ana.reach.members.invite(space, { roles: ["administers"], products: null, email: null });
    await bia.reach.invitation(token).accept();
    const link = await ask(ana.id);
    await bia.reach.members.remove(space, bia.id);
    await expect(accounts.erase(link, ana.id)).rejects.toBeInstanceOf(InvalidMember);
    expect(await kept(ana.id)).toBe(true);
    expect(await inObject(space, "select user_id from space_members")).toEqual([{ user_id: ana.id }]);
  });

  test("two administrators who delete their accounts at once leave one of them", async () => {
    const { ana, space } = await spaceWithProduct();
    const bia = await someone();
    const { token } = await ana.reach.members.invite(space, { roles: ["administers"], products: null, email: null });
    await bia.reach.invitation(token).accept();
    const links = [await ask(ana.id), await ask(bia.id)];
    const erased = await Promise.allSettled([accounts.erase(links[0]!, ana.id), accounts.erase(links[1]!, bia.id)]);
    expect(erased.map((e) => e.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect([await kept(ana.id), await kept(bia.id)].filter(Boolean)).toHaveLength(1);
  });

  test("a run that stopped halfway is finished with the same link, which then holds no more", async () => {
    const bruno = await someone();
    const { ana, space } = await joinedBy(bruno, []);
    const link = await ask(bruno.id);
    await d1.insert(shared.oauthClients).values({ id: bruno.id, clientId: bruno.id, redirectUris: "[]" });
    await d1.insert(shared.agentSpaces).values({ userId: bruno.id, clientId: bruno.id, spaceId: space });
    const stopped = accountsWhere(() => Promise.reject(new Error("no answer")));
    await expect(stopped.erase(link, bruno.id)).rejects.toThrow();
    expect(await d1.select().from(shared.agentSpaces).where(eq(shared.agentSpaces.userId, bruno.id))).toEqual([]);
    expect(await inObject(space, "select user_id from space_members")).toEqual([{ user_id: ana.id }]);
    expect(await kept(bruno.id)).toBe(true);
    await accounts.erase(link, bruno.id);
    expect(await kept(bruno.id)).toBe(false);
    await expect(accounts.erase(link, bruno.id)).rejects.toBeInstanceOf(InvalidMember);
  });
});

describe("the daily run", () => {
  const day = 86_400_000;

  test("erases the spaces that are due, and tries again the one that failed", async () => {
    const [due, waiting] = [await spaceWithProduct(), await spaceWithProduct()];
    await freeze(due.space, new Date(Date.now() - 1000));
    await freeze(waiting.space, new Date(Date.now() + day));
    const db = d1 as unknown as Db;
    const failing = await eraseDueSpaces(db, () => Promise.reject(new Error("no answer")));
    expect(failing.failures.map((f) => f.space)).toContain(due.space);
    expect((await eraseDueSpaces(db, eraseInItsObject(bindings))).erased).toContain(due.space);
    expect(await due.ana.reach.spaces.list()).toEqual([]);
    expect(await waiting.ana.reach.spaces.list()).toHaveLength(1);
  });

  test("forgets expired sessions and the address of an expired invite, also in a frozen space (RULARK-222)", async () => {
    const { ana, space } = await spaceWithProduct();
    await ana.reach.members.invite(space, { roles: [], products: null, email: "bruno@example.com" });
    await d1.insert(shared.sessions).values([["old", -1], ["live", 30 * day]].map(([id, left]) => ({ id: `${id}-${space}`, token: `${id}-${space}`, userId: ana.id, expiresAt: new Date(Date.now() + Number(left)) })));
    await freeze(space, new Date(Date.now() + 30 * day));
    const failing = await spaceWithProduct();
    await failing.ana.reach.members.invite(failing.space, { roles: [], products: null, email: "caio@example.com" });
    const inFailing = (statement: string) => runInDurableObject(bindings.SPACE.getByName(String(failing.space)) as unknown as DurableObjectStub, (_object, state) => void state.storage.sql.exec(statement));
    const run = (now: Date) => eraseExpiredRecords(d1 as unknown as Db, undefined, now, eraseAddressesInObjects(bindings));
    const stub = bindings.SPACE.getByName(String(space)) as unknown as DurableObjectStub;
    const addresses = () => runInDurableObject(stub, (_object, state) => state.storage.sql.exec("select email from space_invites").toArray().map((r: { email?: unknown }) => r.email));
    const tokens = () => d1.select().from(shared.inviteTokens).where(eq(shared.inviteTokens.spaceId, space));

    await run(new Date());
    expect((await d1.select({ id: shared.sessions.id }).from(shared.sessions).where(eq(shared.sessions.userId, ana.id))).map((s) => s.id)).toEqual([`live-${space}`]);
    expect(await addresses()).toEqual(["bruno@example.com"]);
    // A space that fails is named, and does not keep the others from forgetting.
    await inFailing("create trigger trouble before update on space_invites begin select raise(abort, 'trouble'); end");
    await expect(run(new Date(Date.now() + 8.5 * day))).rejects.toThrow(`space ${failing.space} (`);
    expect(await d1.select().from(shared.inviteTokens).where(eq(shared.inviteTokens.spaceId, failing.space))).toHaveLength(1);
    await inFailing("drop trigger trouble");
    expect(await addresses()).toEqual([null]);
    expect(await tokens()).toEqual([]);
  });
});
