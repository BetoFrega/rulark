import { env, exports } from "cloudflare:workers";
import { applyD1Migrations, runInDurableObject } from "cloudflare:test";
import type { DurableObjectState } from "@cloudflare/workers-types";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import pg from "pg";
import { beforeEach, expect, test } from "vitest";
import worker, { type Operator as OperatorEntrypoint, type Space } from "../../src/cloud/copy-worker";
import * as shared from "../../src/db/shared-sqlite-schema";
import { d1Store } from "../../src/d1-spaces";
import type { D1Env } from "../../src/entry/d1-worker";
import { openPostgres } from "../../src/entry/worker";
import { clientConfig, databaseUrl } from "#test-env";

// Which PostgreSQL of test/copy-seed.ts the Worker reaches.
let database = "rulark_test_move";

// The Worker makes its own clients, which need the socket of test/env.workers.ts here.
pg.Client = class extends pg.Client {
  constructor() {
    super({ ...clientConfig(), connectionString: databaseUrl().replace("rulark_test_move", database) });
  }
};

const bindings = env as unknown as D1Env & { MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
const { Operator } = exports as unknown as { Operator: Pick<OperatorEntrypoint, "copy" | "check" | "reset" | "back"> };
const d1 = drizzle(bindings.DB);

const inSpace = <T>(space: number, work: (sql: DurableObjectState["storage"]["sql"]) => T) => runInDurableObject(bindings.SPACE.getByName(String(space)) as never, (_object, state) => work(state.storage.sql as never));
async function withPostgres<T>(work: (run: (statement: string) => Promise<unknown>) => Promise<T>): Promise<T> {
  const { db, close } = await openPostgres(bindings);
  try {
    return await work((statement) => db.execute(sql.raw(statement)));
  } finally {
    await close();
  }
}
const spaceNamed = async (name: string) => (await d1.select({ id: shared.spaces.id, name: shared.spaces.name }).from(shared.spaces)).find((space) => space.name === name)!.id;

const objectOf = (space: number) => bindings.SPACE.getByName(String(space)) as unknown as Pick<Space, "copy" | "check" | "refuseUsed" | "reset">;

beforeEach(async () => {
  database = "rulark_test_move";
  await applyD1Migrations(bindings.DB, bindings.MIGRATIONS);
  // The object erases also what a test changed, which the operator's command refuses.
  for (const { id } of await d1.select({ id: shared.spaces.id }).from(shared.spaces)) await objectOf(id).reset();
  await Operator.reset();
});

test("everything moves, each person reads their Rules there, and the check tells what does not match", async () => {
  // Nobody uses Rulark meanwhile.
  expect(worker.fetch().status).toBe(503);
  const report = await Operator.copy();
  // The migrations of PostgreSQL make the first space.
  expect(report).toMatchObject({ spaces: 3, rules: 2, different: [] });
  for (const [login, space, id] of [["ana", "Acme", "SHOP-001"], ["bruno", "Globex", "MAPS-001"]] as const) {
    const reach = d1Store(bindings).store.reachesOf({ login, userId: login })("web");
    const rule = await reach.at(id.slice(0, 4))((calls) => calls.getRule(id));
    expect(rule).toMatchObject({ approved: { sentence: `Refunds of ${space} take 5 days.` }, pending: { sentence: `Refunds of ${space} take 3 days.`, questions: [{ reason: "Also abroad?" }] } });
  }
  // Again, as after a run that stopped.
  expect(await Operator.copy()).toEqual(report);

});

test("the check finds what PostgreSQL got after the copy, and the operator copies again", async () => {
  await Operator.copy();
  const acme = await spaceNamed("Acme");
  await withPostgres(async (run) => {
    await run(`update users set name = 'Late' where id = 'ana'`);
    await run(`update space_${acme}.products set name = 'Late'`);
    try {
      const late = [expect.stringMatching(/^users: /), expect.stringMatching(new RegExp(`^space ${acme}: products: `))];
      expect((await Operator.check()).different).toEqual(late);
      // A second copy never goes over the first.
      expect((await Operator.copy()).different).toEqual(late);
      await Operator.reset();
      expect(await Operator.copy()).toMatchObject({ spaces: 3, rules: 2, different: [] });
    } finally {
      await run(`update users set name = 'ana' where id = 'ana'`);
      await run(`update space_${acme}.products set name = 'Shop'`);
    }
  });
});

test("the check finds rows that the role of a space does not see", async () => {
  const policy = await withPostgres(async (run) => {
    await Operator.copy();
    const acme = await spaceNamed("Acme");
    await Operator.reset();
    const hide = `create policy hidden on space_${acme}.version_questions as restrictive for select to rulark_space using (false)`;
    await run(hide);
    try {
      return (await Operator.copy()).different.map((line) => line.replace(String(acme), "N"));
    } finally {
      await run(`drop policy hidden on space_${acme}.version_questions`);
    }
  });
  expect(policy).toEqual(["space N: version_questions: 1 rows in PostgreSQL, 0 in SQLite"]);
});

test("the check finds a text that does not open", async () => {
  await Operator.copy();
  await inSpace(await spaceNamed("Acme"), (sql) => sql.exec("update version_questions set reason = ' enc:1:AAAA'"));
  expect((await Operator.check()).different).toEqual([expect.stringMatching(/version_questions: /), expect.stringContaining("version_questions.reason of version 2 does not open")]);
});

test("a space whose copy fails holds nothing, and the same command goes on", async () => {
  await Operator.copy();
  const acme = await spaceNamed("Acme");
  await Operator.reset();
  const object = objectOf(acme);
  // Makes the tables.
  await object.check();
  await inSpace(acme, (sql) => sql.exec("create trigger stop before insert on version_questions begin select raise(abort, 'stopped'); end"));
  await expect((async () => object.copy())()).rejects.toThrow("stopped");
  expect(await inSpace(acme, (sql) => sql.exec("select id from products").toArray())).toEqual([]);
  await inSpace(acme, (sql) => sql.exec("drop trigger stop"));
  expect(await Operator.copy()).toMatchObject({ rules: 2, different: [] });
});

test("nothing is erased once somebody changed the copy, also when the change leaves no time behind", async () => {
  const refused = () => expect((async () => Operator.reset())()).rejects.toThrow("Nothing was erased");
  await Operator.copy();
  await d1.run(sql`update users set name = 'Ana Lima' where id = 'ana'`);
  await refused();
  await d1.run(sql`update users set name = 'ana' where id = 'ana'`);
  const acme = await spaceNamed("Acme");
  await objectOf(acme).refuseUsed();
  const removed = await inSpace(acme, (own) => own.exec("delete from version_questions returning id").toArray());
  expect(removed).toHaveLength(1);
  await refused();
  // Ana reads her Rules as before.
  const reach = d1Store(bindings).store.reachesOf({ login: "ana", userId: "ana" })("web");
  expect(await reach.at("SHOP")((calls) => calls.getRule("SHOP-001"))).toMatchObject({ id: "SHOP-001" });
});

test("what people wrote after the switch goes to a new PostgreSQL, and never to one in use", async () => {
  await Operator.copy();
  const { store } = d1Store(bindings);
  for (const [login, space, product] of [["ana", "Acme", "SHOP"], ["bruno", "Globex", "MAPS"]] as const) {
    const reach = store.reachesOf({ login, userId: login })("web");
    await reach.at(product)((calls) => calls.createRule({ product, area: "Checkout", sentence: "Cards are kept.", examples: [], derivedFrom: `${product}-001` }));
    // Both objects give their invite the same id.
    await reach.members.invite(await spaceNamed(space), { roles: ["builds"], products: null, email: null });
  }
  const made = await store.reachesOf({ login: "ana", userId: "ana" })("web").spaces.create("Initech");
  const initech = store.reachesOf({ login: "ana", userId: "ana" })("web").in(made);
  await initech((calls) => calls.registerProduct({ name: "Printer", prefix: "INK" }));
  // INK stays reserved, which only D1 and the former prefixes say.
  await initech((calls) => calls.changeProduct("INK", { prefix: "PAPER" }));
  // D1 forgets an invite a day after its object does.
  await d1.insert(shared.inviteTokens).values({ tokenHash: "old", spaceId: made, invitedBy: "ana", madeAt: new Date() });
  // Typed in a space that an interrupted run left behind when another proved it.
  await initech((calls) => calls.connectRepository("PAPER", "acme/shop"));
  await inSpace(await spaceNamed("Acme"), (own) => own.exec("insert into product_repositories (product_id, name, github_id, connected_by) select id, 'acme/shop', 7, 'ana' from products"));
  await d1.insert(shared.spaceRepositories).values({ spaceId: await spaceNamed("Acme"), productId: 1, name: "acme/shop", githubId: 7 });
  // Better Auth writes JSON as text, with the keys in any order, and anyone registers an agent with any name.
  await d1.insert(shared.oauthClients).values({ name: "a\0b", id: "c", clientId: "agent", redirectUris: '["http://localhost/cb"]', metadata: '{"b":1,"a":"\\u0000"}' });

  await expect((async () => Operator.back())()).rejects.toThrow("in use");
  database = "rulark_test_move_back";
  // A Rulark that nobody joined yet may have only a waitlist.
  await withPostgres((run) => run("insert into cloud_waitlist (github_id, github_login, link_code) values ('5', 'eva', 'e')"));
  await expect((async () => Operator.back())()).rejects.toThrow("in use");
  await withPostgres((run) => run("delete from cloud_waitlist"));
  expect(await Operator.back()).toMatchObject({ spaces: 4, rules: 4, different: [] });
  await expect((async () => Operator.back())()).rejects.toThrow("in use");
  // The next space and the next Rule get an id that nobody had.
  await withPostgres(async (run) => {
    const { rows } = (await run("select rulark_create_space('Next', 'ana') as id")) as { rows: { id: number }[] };
    expect(rows[0]!.id).toBe(made + 1);
  });
});
