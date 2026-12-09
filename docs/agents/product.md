# Product documentation

| Function | Canonical location |
| --- | --- |
| Product direction, problem, adopters, vocabulary, MVP scope, open questions | Product plan in the maintainer's Notion (Portuguese, not public). Agents with access read it through the Notion connector; others ask the maintainer. |
| Delivery slices: usable result, scope, acceptance, exposure | [docs/slices](../slices), one file per slice |
| Executable work | `.scratch/<slice>/issues/` (see [issue-tracker.md](issue-tracker.md)) |
| Architecture decisions | [docs/adr](../adr) |

Rules: a slice references the plan instead of copying it. Product decisions are made by the maintainer; a ticket or ADR is not approval of a product change. When Rulark can store its own Rules (end of slice 1), product behavior moves into Rulark as Rules, and this file will point there.
