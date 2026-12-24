# 03: Tudo Macaé sends its evidence

## Action and scope
Connect BetoFrega/tudo-macae to the product Tudo Macaé (TDM) over MCP, and add the job that sends the evidence to its `deploy.yml`, in a pull request there. The job runs after `checks`, `production` and `workers`, also when one of them failed. The `checks` job writes a JSON report for each of its test steps.

## Expected output and done criteria
- [ ] The unit, integration, Worker and Playwright tests each write a report. A run that stops at the first failure still sends what it has.
- [ ] The token that Rulark trusts is only in the job that sends, which installs no package and runs no test.
- [ ] The log of a run on `main` shows that Rulark accepted the evidence for TDM.
- [ ] That repository's agent instructions say to name the Rule and version in the tests, and on an Implements line in the pull request.

## Validation
A run on `main` after the merge there. The first Rule of Tudo Macaé that is approved and built then shows its marks; this ticket does not wait for one.

## References
[Slice 6](../../../docs/slices/slice-6.md), [deploy.yml of Tudo Macaé](https://github.com/BetoFrega/tudo-macae/blob/main/.github/workflows/deploy.yml).

GitHub records two `production` deployments in each run of that workflow, one for the API and one for the web. When only the API one succeeds, Rules show Deployed although the web part failed. RULARK-022 asks only for the latest successful deployment.

Some journeys run twice in `checks`, on two renderers, and skip themselves on the one production does not use. A skipped test does not count as passed (RULARK-023), so the report of that run must leave those journeys out.

## Prerequisites
02, and write access to BetoFrega/tudo-macae.

## Readiness
Blocked by 02.
