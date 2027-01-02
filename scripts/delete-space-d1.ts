// The command of scripts/delete-space.ts on a Rulark on D1, which this file replaces at the switch (docs/slices/cloudflare-migration.md):
// npm run delete-space:d1 -- <id> "<name>" [environment].
import type { Operator } from "../src/entry/d1-worker";
import { askOperator } from "./operator-d1";

const [id, name, environment] = process.argv.slice(2);
if (!id || !/^\d{1,9}$/.test(id) || !name) throw new Error('Run npm run delete-space:d1 -- <id> "<name>" [environment]');
const deleted = await askOperator(environment, (operator: Pick<Operator, "deleteSpace">) => operator.deleteSpace(Number(id), name));
if (!deleted) throw new Error(`No space has the id ${id} and the name ${name}. Nothing was deleted.`);
console.log(`The space ${name} is deleted.`);
