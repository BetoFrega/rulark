# Agent instructions

Rulark stores a product's rules and shows, for each one, whether it is in a ticket, in the code, in production, and tested. Rulark is open source: everything in this repository (code, docs, tickets, commits, PRs, UI and MCP tool text) is in English.

## Before you change code

- Read the slice you are working on in [docs/slices](docs/slices) and its tickets in `.scratch/<slice>/issues/`.
- Read the approved Rules of the Areas you are changing in Rulark's own Rulark, with the `list_rules` (product `RULARK`) and `get_rule` tools of the `rulark` MCP server ([README](README.md#claude-code-plugin)). Build the approved version, unless the person asks for a pending one; for a Rule never approved, build the pending version only when the person asks or an agent stored it while building this change or one it is built on. When the server is missing or refuses sign-in, say so instead of guessing the Rules.
- Read the ADRs in [docs/adr](docs/adr). Surface a conflict with an ADR instead of overriding it.
- A change in what a skill in [plugin/skills](plugin/skills) makes an agent do is a product behavior change: it needs an approved Rule in the Area Plugin of RULARK before it merges.
- Run `npm run check` before pushing. It runs lint, typecheck, the tests on Node and inside the Workers runtime, and the Workers build.

## Agent skills

- Issue tracker: [docs/agents/issue-tracker.md](docs/agents/issue-tracker.md)
- Tracker labels: [docs/agents/triage-labels.md](docs/agents/triage-labels.md)
- Domain: [docs/agents/domain.md](docs/agents/domain.md)
- Product documentation: [docs/agents/product.md](docs/agents/product.md)
- Observability: [OBSERVABILITY.md](OBSERVABILITY.md)
- Accessibility: [ACCESSIBILITY.md](ACCESSIBILITY.md)

### Information density
While reading or producing logs, documentation, instructions, and responses, flag
content that is substantially reducible without losing facts, constraints, decisions,
or relevant evidence. Indicators include repetition without new information, routine
logs without diagnostic value, unselected dumps, and duplicated or rephrased
instructions. Use
`‼️ LOW INFORMATION DENSITY ‼️ — <location>: <concrete evidence>; <proposed reduction>.`
Emit one flag per distinct cause and group similar occurrences. Preserve details needed
for comprehension, failure reproduction, and audit; size alone is not a defect.
Correct content produced or edited within the active scope before finishing.

For a flag in pre-existing or out-of-scope content, delegate `$report-low-density` to a
subagent with the exact flag, source, minimal reproduction command or steps, and the
relevant revision and environment. Delegation authorizes preparation and duplicate
detection; changing the tracker needs more. If the active task does not contain the user's
explicit request or approval to publish the exact report, the reporter returns the
complete proposed issue and the parent asks before delegating publication. If no
subagent is available or publication cannot be confirmed, preserve the flag and
reproduction pointers, distinguish approval required or confirmed absence from an
unresolved write, state the remediation path, and stop.

For focused investigation, use `$investigate-low-density`. When the user explicitly
requests investigation of an assigned low-density tracker issue, one append-only
findings comment is within that task's scope; remediation and state changes are not.
