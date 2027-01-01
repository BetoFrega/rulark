// The commands of scripts/block.ts on a Rulark on D1, which this file replaces at the switch (docs/slices/cloudflare-migration.md):
// npm run block:d1|unblock:d1 -- person <login> | space <prefix or id>, then what says which database, such as --remote --env cloud.
import { execFileSync } from "node:child_process";
import { blockSql } from "../src/core/block-sql";

const [action, kind, name, ...database] = process.argv.slice(2);
if (!name || (kind !== "person" && kind !== "space") || database.length === 0) throw new Error(`Run npm run ${action}:d1 -- person <login> --remote --env <environment>, or the same with space <prefix or id>`);
const blocked = action === "block";
const printed = execFileSync("wrangler", ["d1", "execute", "DB", "--config", "wrangler.d1.jsonc", "--json", "--command", blockSql(kind, name, blocked), ...database], { encoding: "utf8", stdio: ["inherit", "pipe", "inherit"] });
const [found] = (JSON.parse(printed) as { results: { name: string }[] }[])[0]!.results;
if (!found) throw new Error(kind === "person" ? `Nothing was changed: no account has the login ${name}.` : `Nothing was changed: no space has the id, or a product with the prefix, ${name}.`);
console.log(`${blocked ? "blocked" : "unblocked"} the ${kind} ${found.name}`);
