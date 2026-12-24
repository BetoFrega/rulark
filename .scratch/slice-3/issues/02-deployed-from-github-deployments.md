# 02: The Rule list shows which Rules are in production

## Action and scope
A workflow records a GitHub deployment to `production` when the `Workers Builds: rulark` check run on `main` succeeds, and sends Rulark the latest successful production deployment with the merged pull requests it contains. Rulark shows Deployed with the version and a link to the deployment.

The workflow runs on the push to `main` and waits for the check run. GitHub does not send the `check_run` event for a commit that GitHub Actions also checks.

## Expected output and done criteria
- [x] The examples of RULARK-022 hold, and those of RULARK-024 and RULARK-025 for Deployed.
- [x] A check run that failed, or that belongs to another branch, records no deployment.
- [x] RULARK-001 to RULARK-019 show Deployed on https://rulark.frega.workers.dev after the first recorded deployment.

## Validation
Core, web and MCP tests. After the merge, compare the deployment on GitHub with the commit of the check run and read the marks back.

## References
[Slice 3](../../../docs/slices/slice-3.md), [ADR 0004](../../../docs/adr/0004-status-evidence-from-ci.md).

## Prerequisites
01. RULARK-022 approved.

## Readiness
Done. The marks of RULARK-001 to RULARK-027 read back on https://rulark.frega.workers.dev on 2026-12-23, after pull request 30.
