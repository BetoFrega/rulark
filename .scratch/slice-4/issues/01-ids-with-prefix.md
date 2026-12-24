# 01: The existing Rules have ids such as RULARK-005

## Action and scope
Rulark gains products, and every existing Rule moves to the product Rulark, prefix RULARK, with the number it has. The id with the prefix replaces RULE-NNN in the web addresses, in the MCP tools, on Implements lines and in test names. RULE-NNN is no longer an id.

## Expected output and done criteria
- [x] The examples of RULARK-082 hold.
- [x] After the migration, every Rule keeps its number, versions, questions, moves, takes and marks, including archived Rules and those in the icebox.
- [x] An Implements line or a test name with an unknown prefix changes no mark, and the CI log lists the unknown id of an Implements line.
- [x] A product other than Rulark with a Rule of the same number does not change the marks of the Rule in Rulark, and the reverse.
- [x] The tests, documents, tickets and plugin skills of this repository name Rules by their new ids, and the plugin has a new version.
- [x] The descriptions of the merged pull requests with an Implements line (15, 26, 30 and 33, and any merged since) name the new ids. Add a line with them right before the merge and keep the old line until the new Worker is live, so the Merged and Deployed marks hold whichever Worker reads the next evidence. Tested comes from the test names: run the CI of the merge commit again if it sent its tests before the new Worker was live.
- [x] The Worker in production before the deploy keeps reading, changing and creating Rules on the migrated database, also when publishing the new one fails.
- [x] After the deploy and a CI run on `main`, every Rule that was Merged, Deployed or Tested before the migration still is, on https://rulark.frega.workers.dev.

## Validation
Core, web and MCP tests on Node and inside the Workers runtime. Rehearse the migration on a copy of the production data and compare it before and after; that copy never enters the repository. After the deploy, read the marks back.

## References
[Slice 4](../../../docs/slices/slice-4.md). Rule [082](https://rulark.frega.workers.dev/rules/RULARK-082); the marks follow [020](https://rulark.frega.workers.dev/rules/RULARK-020), [022](https://rulark.frega.workers.dev/rules/RULARK-022) and [023](https://rulark.frega.workers.dev/rules/RULARK-023). [ADR 0004](../../../docs/adr/0004-status-evidence-from-ci.md) describes the evidence.

## Prerequisites
RULARK-082 approved.

## Delivery
In one pull request with 02 and 03.

## Readiness
Done. The 84 Rules and the marks of the 28 built ones read back with their new ids on https://rulark.frega.workers.dev on 2026-12-24, after pull request 37.
