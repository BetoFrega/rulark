# Slice 3: Each Rule shows whether it is merged, deployed and tested

Status: accepted (2026-12-23) · Decided by: Beto Frega, who approved RULARK-020 to RULARK-027 · Architecture: [ADR 0004](../adr/0004-status-evidence-from-ci.md)

## Usable result
The PO opens the Rule list and sees, for each of Rulark's own Rules, whether it is in the code, in production and tested, each with a link to the proof. After approving a change, the PO sees which version the product still runs.

## Scope
The approved Rules are the contract; read them in Rulark. This table says which ticket builds each one.

| Ticket | Rules |
| --- | --- |
| [01](../../.scratch/slice-3/issues/01-merged-from-pull-requests.md): Merged, from pull requests | [020](https://rulark.frega.workers.dev/rules/RULARK-020), [024](https://rulark.frega.workers.dev/rules/RULARK-024), [025](https://rulark.frega.workers.dev/rules/RULARK-025), [027](https://rulark.frega.workers.dev/rules/RULARK-027) |
| [02](../../.scratch/slice-3/issues/02-deployed-from-github-deployments.md): Deployed, from GitHub deployments | [022](https://rulark.frega.workers.dev/rules/RULARK-022) |
| [03](../../.scratch/slice-3/issues/03-tested-from-ci.md): Tested, from the CI on `main` | [023](https://rulark.frega.workers.dev/rules/RULARK-023) |
| [04](../../.scratch/slice-3/issues/04-outdated-marks.md): Outdated marks | [026](https://rulark.frega.workers.dev/rules/RULARK-026) |
| [05](../../.scratch/slice-3/issues/05-agents-record-the-pull-request.md): agents record the pull request over MCP | [021](https://rulark.frega.workers.dev/rules/RULARK-021) |

02, 03, 04 and 05 each need only 01, so they can be built in any order after it. 02 and 03 extend RULARK-024 and RULARK-025 to their own mark.

## Out of this slice
Any tracker, and with it Ticketed (RULARK-008); a GitHub App; separating Rules by product, which is the next slice (Beto Frega, 2026-12-23); a public GitHub Action; counting which examples of a Rule are tested; blocking a merge when a Rule has no test; noticing a rollback made outside GitHub.

## Assumptions
The Rules do not cover these cases. Each is easy to change.

- The connected repositories are set in the Worker's configuration, not in the web app. Until Rules are separated by product, a connected repository can send evidence for any Rule. This slice connects only Rulark's own.
- When several pull requests implement the same version, the first one merged makes it Merged.
- A merged pull request that is reverted later keeps its versions Merged. To take the mark away, remove its Implements line.
- An Implements line inside a code block or an HTML comment does not count, so a template or a sample does not mark a Rule.
- When the CI stops before the tests, no Rule is Tested until the next run on `main` finishes them.
- An Implements line that names an unknown Rule or version changes nothing, and the CI log lists it.

## Exposure
No flag. Merging to `main` updates Rulark's own Rulark. Until the first evidence arrives, no Rule shows a mark.
