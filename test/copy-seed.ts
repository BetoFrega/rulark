// A Rulark Cloud on PostgreSQL for test/durable-object/move.copy-test.ts, which cannot make it: its Worker has the queries of SQLite.
import pg from "pg";
import { migrateDatabase } from "../scripts/migrate-database";
import { emails, waitlist } from "../src/cloud/schema";
import { reachOf } from "../src/core/spaces";
import { createDb } from "../src/db/client";
import { users } from "../src/db/schema";
import { stepsIn } from "./core";
import { databaseUrl } from "./env.node.ts";

const NAME = "rulark_test_move";
const connect = async (connectionString: string) => {
  const client = new pg.Client({ connectionString });
  await client.connect();
  return client;
};

const server = await connect(databaseUrl());
const urlOf = (name: string) => databaseUrl().replace(/\/[^/]+$/, `/${name}`);
// The way back writes in the second, which stays empty here.
for (const name of [NAME, `${NAME}_back`]) {
  await server.query(`drop database if exists ${name} with (force)`);
  await server.query(`create database ${name}`);
  await migrateDatabase(urlOf(name));
}
await server.end();

const client = await connect(urlOf(NAME));
const db = createDb(client);
await db.insert(users).values(["ana", "bruno"].map((id) => ({ id, name: id, email: `${id}@example.com`, githubLogin: id })));
await db.insert(waitlist).values({ githubId: "9", githubLogin: "gil", linkCode: "g" });
await db.insert(emails).values({ githubId: "9", confirmed: "gil@example.com" });
// The master key of vitest.config.ts.
const encryption = { masterKey: "test-master-key-not-for-production", sealing: true };
for (const [login, space, prefix] of [["ana", "Acme", "SHOP"], ["bruno", "Globex", "MAPS"]] as const) {
  const reach = reachOf(db, { login, userId: login }, "web", encryption);
  const act = stepsIn(reach.in(await reach.spaces.create(space)));
  await act.registerProduct({ name: "Shop", prefix });
  const { id } = await act.createRule({ product: prefix, area: "Checkout", sentence: `Refunds of ${space} take 5 days.`, examples: ["Given a refund"], reason: "Trust." });
  await act.approveRule(id, (await act.getRule(id)).pending!);
  await act.changeRule(id, { sentence: `Refunds of ${space} take 3 days.`, changeReason: "Faster bank." });
  await act.askQuestion(id, { version: 2, reason: "Also abroad?" });
}
await client.end();
