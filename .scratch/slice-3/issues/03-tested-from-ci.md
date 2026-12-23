# 03: The Rule list shows which Rules are tested

## Action and scope
The CI on `main` sends Rulark the result of every test that names a Rule and a version (`RULE-005 v1`). Rulark shows Tested with the version and a link to the CI run. The tests that name Rules today get the version, and RULE-001, RULE-003 and RULE-004, which no test names, get one on the tests that cover them.

## Expected output and done criteria
- [x] The examples of RULE-023 hold, and those of RULE-024 and RULE-025 for Tested.
- [x] A CI run on `main` with failed tests still sends its results.
- [x] The suite runs on Node and inside the Workers runtime; a named test that fails in either one counts as failed.
- [x] Every one of RULE-001 to RULE-019 is named, with its version, by at least one test that checks it, and shows Tested on https://rulark.frega.workers.dev.

## Validation
Core, web and MCP tests. After the merge, compare the marks with the CI run on `main`.

## References
[Slice 3](../../../docs/slices/slice-3.md), [ADR 0004](../../../docs/adr/0004-status-evidence-from-ci.md).

## Prerequisites
01. RULE-023 approved.

## Readiness
Done. The marks of RULE-001 to RULE-027 read back on https://rulark.frega.workers.dev on 2026-12-23, after pull request 30.
