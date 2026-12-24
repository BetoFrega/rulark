# 01: The existing Rules have ids such as RULARK-005

## Action and scope
Rulark gains products, and every existing Rule moves to the product Rulark, prefix RULARK, with the number it has. The id with the prefix replaces RULE-NNN in the web addresses, in the MCP tools, on Implements lines and in test names. RULE-NNN is no longer an id.

## Expected output and done criteria
- [ ] The examples of RULE-082 hold.
- [ ] After the migration, every Rule keeps its number, versions, questions, moves, takes and marks, including archived Rules and those in the icebox.
- [ ] An Implements line or a test name with an unknown prefix changes no mark, and the CI log lists the unknown id of an Implements line.
- [ ] A product other than Rulark with a Rule of the same number does not change the marks of the Rule in Rulark, and the reverse.
- [ ] The tests, documents, tickets and plugin skills of this repository name Rules by their new ids, and the plugin has a new version.
- [ ] The descriptions of the merged pull requests with an Implements line (15, 26, 30 and 33, and any merged since) name the new ids. Edit them right before the merge.
- [ ] After the deploy and a CI run on `main`, every Rule that was Merged, Deployed or Tested before the migration still is, on https://rulark.frega.workers.dev.

## Validation
Core, web and MCP tests on Node and inside the Workers runtime. Rehearse the migration on a copy of the production data and compare it before and after; that copy never enters the repository. After the deploy, read the marks back.

## References
[Slice 4](../../../docs/slices/slice-4.md). Rule [082](https://rulark.frega.workers.dev/rules/RULE-082); the marks follow [020](https://rulark.frega.workers.dev/rules/RULE-020), [022](https://rulark.frega.workers.dev/rules/RULE-022) and [023](https://rulark.frega.workers.dev/rules/RULE-023). [ADR 0004](../../../docs/adr/0004-status-evidence-from-ci.md) describes the evidence.

## Prerequisites
RULE-082 approved.

## Readiness
Needs info. Waits for Beto Frega to approve RULE-082.
