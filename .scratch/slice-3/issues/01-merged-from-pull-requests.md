# 01: The Rule list shows which Rules are merged

## Action and scope
On each push to `main`, the CI sends Rulark the merged pull requests with their Implements lines (`Implements RULE-005 v1`). Rulark checks the sender's GitHub Actions token, stores the evidence with the repository it came from, and shows Merged with the version and a link to the pull request on the Rule list, on the Rule page and in the MCP tools that read Rules. The merged pull requests that built RULE-001 to RULE-019 get their Implements lines.

## Expected output and done criteria
- [x] The examples of RULE-020 and RULE-027 hold, and those of RULE-024 and RULE-025 for Merged.
- [x] A token with a wrong signature, issuer, audience, repository or branch, or an expired one, is refused and stores nothing.
- [x] The route is rate limited like the other open routes, and the fitness function that requests every route without a token covers it.
- [x] Two connected repositories with a pull request of the same number keep separate evidence.
- [x] Sending the same evidence twice changes no mark.
- [x] The CI log lists each Implements line that names an unknown Rule or version, or no version.
- [x] RULE-001 to RULE-019 show Merged on https://rulark.frega.workers.dev, each linked to the pull request that built it.
- [x] `docs/agents/domain.md` describes separate marks instead of a status ladder, and the README says how a repository connects.

## Validation
Core, web and MCP tests on Node and inside the Workers runtime, with tokens signed by a test key; axe on the list and the Rule page with marks. After the merge, read the marks back on Rulark's own Rulark.

## References
[Slice 3](../../../docs/slices/slice-3.md), [ADR 0004](../../../docs/adr/0004-status-evidence-from-ci.md).

## Prerequisites
RULE-020 v2, RULE-024, RULE-025 and RULE-027 v2 approved.

## Readiness
Done. The marks of RULE-001 to RULE-027 read back on https://rulark.frega.workers.dev on 2026-12-23, after pull request 30.
