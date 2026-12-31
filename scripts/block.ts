// npm run block|unblock -- person <login> | space <prefix of one of its products, or its id> (README, "Blocking a person or a space").
import pg from "pg";
import { setPersonBlocked, setSpaceBlocked } from "../src/core/blocks";
import { createDb } from "../src/db/client";

const [action, kind, name] = process.argv.slice(2);
if (!name || (kind !== "person" && kind !== "space")) throw new Error(`Run npm run ${action} -- person <login>, or npm run ${action} -- space <prefix or id>`);
const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const db = createDb(client);
  const blocked = action === "block";
  const found = kind === "person" ? (await setPersonBlocked(db, name, blocked)) && name : await setSpaceBlocked(db, name, blocked);
  if (!found) throw new Error(kind === "person" ? `Nothing was changed: no account has the login ${name}.` : `Nothing was changed: no space has the id, or a product with the prefix, ${name}.`);
  console.log(`${blocked ? "blocked" : "unblocked"} the ${kind} ${found}`);
} finally {
  await client.end();
}
