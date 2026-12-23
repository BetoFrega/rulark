# 02: The Rule list shows which Rules are in production

## Action and scope
A workflow records a GitHub deployment to `production` when the `Workers Builds: rulark` check run on `main` succeeds, and sends Rulark the latest successful production deployment with the merged pull requests it contains. Rulark shows Deployed with the version and a link to the deployment.

The workflow runs on the push to `main` and waits for the check run. GitHub does not send the `check_run` event for a commit that GitHub Actions also checks.

## Expected output and done criteria
- [x] The examples of RULE-022 hold, and those of RULE-024 and RULE-025 for Deployed.
- [x] A check run that failed, or that belongs to another branch, records no deployment.
- [x] RULE-001 to RULE-019 show Deployed on https://rulark.frega.workers.dev after the first recorded deployment.

## Validation
Core, web and MCP tests. After the merge, compare the deployment on GitHub with the commit of the check run and read the marks back.

## References
[Slice 3](../../../docs/slices/slice-3.md), [ADR 0004](../../../docs/adr/0004-status-evidence-from-ci.md).

## Prerequisites
01. RULE-022 approved.

## Readiness
Done. The marks of RULE-001 to RULE-027 read back on https://rulark.frega.workers.dev on 2026-12-23, after pull request 30.
