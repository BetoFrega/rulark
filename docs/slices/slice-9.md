# Slice 9: The first released version

Status: accepted (RULARK-198, 199 and 200 approved on 2026-12-30) · Version 0.1.0, still alpha · Comes after the move of the database to Cloudflare (decided by Beto Frega, 2026-12-30)

## Usable result
A team that runs its own Rulark knows what it can count on: updating keeps its Rules and approvals, each version says what changed and what to do, and its CI can stay on one version of the status action.

## Scope
The Rules are the contract; read them in Rulark.

| Ticket | Rules | Starts |
| --- | --- | --- |
| [01](../../.scratch/slice-9/issues/01-release-notes.md): CI publishes a version with its notes | [199](https://rulark.frega.dev/rules/RULARK-199) | Done |
| [02](../../.scratch/slice-9/issues/02-update-keeps-rules.md): updating keeps every Rule | [198](https://rulark.frega.dev/rules/RULARK-198) | After the database move |
| [03](../../.scratch/slice-9/issues/03-release-0.1.0.md): release 0.1.0 with an action to pin | [200](https://rulark.frega.dev/rules/RULARK-200) | After 01 and 02 |

## Out of this slice
- A stability promise for the MCP tools or the web app: the version stays below 1.0 and alpha.
- A package in a registry.
- Hosting anywhere but a Cloudflare account, which the database move ends.
