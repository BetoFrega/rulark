// npm run move:d1 -- copy|check|reset|back|check-back: asks the Worker of src/cloud/copy-worker.ts, already published, to copy PostgreSQL
// to D1 and the objects, only to compare them again, or to empty both for another copy. back copies them to a new PostgreSQL database, and
// check-back compares that one again. Fails when something does not match. Delete with PostgreSQL.
import type { Operator, Report } from "../src/cloud/copy-worker";
import { askOperator } from "./operator-d1";

type Moves = Pick<Operator, "copy" | "check" | "reset" | "back">;
const actions: Record<string, (operator: Moves) => Promise<Report | void>> = {
  copy: (operator) => operator.copy(),
  check: (operator) => operator.check(),
  reset: (operator) => operator.reset(),
  back: (operator) => operator.back(),
  "check-back": (operator) => operator.check(true),
};
const action = actions[process.argv[2] ?? ""];
if (!action) throw new Error(`Run npm run move:d1 -- with one of ${Object.keys(actions).join(", ")}`);
const start = Date.now();
const report = await askOperator("copy", action);
if (!report) {
  console.log("D1 and the objects of its spaces are empty.");
  process.exit();
}
const { rows, spaces, rules, different } = report;
console.log(`Compared ${rows} rows of ${spaces} spaces and opened ${rules} Rules in ${((Date.now() - start) / 1000).toFixed(1)} s.`);
if (different.length > 0) throw new Error(`Not the same as PostgreSQL:\n${different.join("\n")}`);
