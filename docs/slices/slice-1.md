# Slice 1: Rulark's rules live in Rulark

Status: accepted (Beto Frega, 2026-12-09) · Decisions: made with Beto on 2026-12-09 (slice = core only; approval only in the web app; tickets in Markdown in this repository) · Architecture: [ADR 0001](../adr/0001-stack.md), [ADR 0002](../adr/0002-architecture-slice-1.md)

## Usable result
The PO uses a local Rulark to store the rules of Rulark itself. The PO's agent creates and changes Rules through MCP; the PO reviews the diff and approves in the web app; coding agents read the approved version through MCP while they build the next slices.

## Scope
- A Rule has a stable id (RULE-001…, never reused), an Area and a version history. Each version has a sentence (required), examples in Given / When / Then form and a reason (both optional).
- An approved version never changes. Changing an approved Rule creates a pending version.
- Approving a version records the Delta from the previous approved version.
- MCP (read and write): create a Rule, change a Rule, list Areas and Rules, read a Rule (approved and pending). No approval tool.
- Web: list by Area with status (pending / approved); Rule page with the pending × approved diff, an Approve button and the history of approved versions.
- Local, one user, no login, listening on localhost only. Data survives restarts (PostgreSQL).

## Out of this slice
Delta to a tracker and the role of tickets (slice 2); GitHub/CI and Merged/Deployed/Tested (slice 3); Outdated; creating or editing Rules in the web app; Notion importer; login, Cloud, workspaces; archiving Rules; public self-host packaging.

## Acceptance
1. Through MCP, the agent creates a Rule in an Area and gets its RULE-ID; the Rule shows in the web app as pending.
2. In the web app, the PO sees the pending text and clicks Approve; the Rule becomes approved.
3. Through MCP, the agent changes the approved Rule; readers still get the approved version; the web app shows the diff and the pending status.
4. The PO approves; the history shows both approved versions and the Delta between them.
5. An agent reading through MCP gets the approved version and is told a pending version exists.
6. No MCP tool approves; changing an unknown Rule or saving blank text returns a clear error.
7. Restarting the server loses no Rules or versions.
8. Closing: the Rules of slice 2 were written through MCP and approved in Rulark itself.

## Exposure
No flag: it runs only on the PO's machine, with no deployment. Exposing it to anyone else requires login, which is a later slice.

## Work
Tickets in [.scratch/slice-1/issues](../../.scratch/slice-1/issues), in dependency order.
