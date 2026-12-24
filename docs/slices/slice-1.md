# Slice 1: Rulark's rules live in Rulark

Status: accepted (Beto Frega, 2026-12-09) · Decisions: made with Beto on 2026-12-09 (slice = core only; approval only in the web app; tickets in Markdown in this repository); 2026-12-10 (Rulark's own Rulark runs on Cloudflare Workers with GitHub login, so the PO approves and cloud agents read through MCP) · Architecture: [ADR 0001](../adr/0001-stack.md), [ADR 0002](../adr/0002-architecture-slice-1.md), [ADR 0003](../adr/0003-hosted-rulark-for-rulark.md)

## Usable result
The PO uses a local Rulark to store the rules of Rulark itself. The PO's agent creates and changes Rules through MCP; the PO reviews the diff and approves in the web app; coding agents read the approved version through MCP while they build the next slices.

## Scope
- A Rule has a stable id (RULARK-001…, never reused), an Area and a version history. Each version has a sentence (required), examples in Given / When / Then form and a reason (both optional).
- An approved version never changes. Changing an approved Rule creates a pending version.
- Approving a version records the Delta from the previous approved version.
- MCP (read and write): create a Rule, change a Rule, list Areas and Rules, read a Rule (approved and pending). No approval tool.
- Web: list by Area, split into Rules waiting for approval and approved ones, with each Rule's full text, the pending × approved diff and an Approve button per pending version; Rule page with the same diff and Approve button, and the history of approved and withdrawn versions.
- Locally: one user, no login, listening on localhost only. Data survives restarts (PostgreSQL).
- MCP: withdraw the pending version of an approved Rule; the withdrawn version stays in the history. Clearing the reason takes `null`.
- Rulark's own Rulark runs on Cloudflare Workers with PostgreSQL on Neon through Hyperdrive. Sign-in with GitHub through Better Auth (allowlist of logins) protects the web app and MCP there; an approval records the approver's GitHub login.

## Out of this slice
Deltas without a tracker (slice 2); a tracker such as Jira or GitHub Issues (a later slice); GitHub/CI and Merged/Deployed/Tested (slice 3); Outdated; creating or editing Rules in the web app, including discarding a pending change there; Notion importer; Cloud for other people, workspaces; archiving Rules; public self-host packaging.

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
No flag. Locally it runs only on the PO's machine. The deployed Rulark for Rulark admits only allowlisted GitHub accounts, today only the PO.

## Work
Tickets in [.scratch/slice-1/issues](../../.scratch/slice-1/issues), in dependency order.
