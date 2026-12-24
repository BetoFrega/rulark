# 02: Any repository can send its evidence, Playwright tests included

## Action and scope
Another repository sends its evidence by adding a job to its workflow, without copying code from this one. The sender reads one or more test reports, each the JSON report of Vitest or Playwright. How it is packaged is an open decision: [ADR 0001](../../../docs/adr/0001-stack.md) plans the GitHub Action in Rust, and the sender that exists is TypeScript that plain Node runs.

## Expected output and done criteria
- [ ] A Playwright test that names a Rule and version counts for Tested as a Vitest one does, including inside `describe` blocks. A test that is skipped, or that passed only after a retry, does not count as passed.
- [ ] A version named in two reports is Tested only when it passed in both. When a report the workflow lists is missing, no test counts as passed.
- [ ] The sender leaves out the text of pull requests that name no Rule.
- [ ] Rulark stores only the pull requests that name a Rule or that an agent recorded, because every push to `main` stores the list again. One recorded after its merge still counts from the next push.
- [ ] This repository's own CI uses the same package as the others.
- [ ] The README has the job to add, with the permissions it needs, and an ADR records how the sender is packaged.

## Validation
Tests of the sender with real reports from both tools, and the CI of this repository on `main`.

## References
[Slice 6](../../../docs/slices/slice-6.md), [ADR 0004](../../../docs/adr/0004-status-evidence-from-ci.md). Rules [020](https://rulark.frega.workers.dev/rules/RULARK-020), [021](https://rulark.frega.workers.dev/rules/RULARK-021), [022](https://rulark.frega.workers.dev/rules/RULARK-022), [023](https://rulark.frega.workers.dev/rules/RULARK-023).

## Prerequisites
01, and Beto Frega's decision on how the sender is packaged.

## Readiness
Blocked by 01.
