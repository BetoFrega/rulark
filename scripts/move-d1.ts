// npm run move:d1 -- copy|check|reset: asks the Worker of src/cloud/copy-worker.ts, already published, to copy PostgreSQL to D1 and the objects,
// only to compare them again, or to empty both for another copy. Fails when something does not match. Delete with PostgreSQL.
import type { Operator } from "../src/cloud/copy-worker";
import { askOperator } from "./operator-d1";

const action = process.argv[2];
if (action !== "copy" && action !== "check" && action !== "reset") throw new Error("Run npm run move:d1 -- copy, check or reset");
const start = Date.now();
const report = await askOperator("copy", async (operator: Pick<Operator, "copy" | "check" | "reset">) => operator[action]());
if (!report) {
  console.log("D1 and the objects of its spaces are empty.");
  process.exit();
}
const { rows, spaces, rules, different } = report;
console.log(`Compared ${rows} rows of ${spaces} spaces and opened ${rules} Rules in ${((Date.now() - start) / 1000).toFixed(1)} s.`);
if (different.length > 0) throw new Error(`Not the same as PostgreSQL:\n${different.join("\n")}`);
