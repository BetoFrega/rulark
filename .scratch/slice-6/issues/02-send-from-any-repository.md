# 02: Any repository can send its evidence, Playwright tests included

## Action and scope
Another repository sends its evidence by adding a job to its workflow, without copying code from this one. The sender reads one or more test reports, each the JSON report of Vitest or Playwright. [ADR 0007](../../../docs/adr/0007-send-status-action.md) says how it is packaged.

## Expected output and done criteria
- [x] A Playwright test that names a Rule and version counts for Tested as a Vitest one does, including inside `describe` blocks. A skipped test does not count as passed.
- [x] A version named in two reports is Tested only when it passed in both. When a report the workflow lists is missing, no test counts as passed.
- [x] The sender leaves out the text of pull requests that name no Rule.
- [x] This repository's own CI uses the same package as the others.
- [x] The README has the job to add, with the permissions it needs, and ADR 0007 records how the sender is packaged.

## Validation
Tests of the sender with real reports from both tools, and the CI of this repository on `main`.

## References
[Slice 6](../../../docs/slices/slice-6.md), [ADR 0004](../../../docs/adr/0004-status-evidence-from-ci.md). Rules [020](https://rulark.frega.workers.dev/rules/RULARK-020), [022](https://rulark.frega.workers.dev/rules/RULARK-022), [023](https://rulark.frega.workers.dev/rules/RULARK-023).

## Prerequisites
01.

## Readiness
Blocked by 01.
