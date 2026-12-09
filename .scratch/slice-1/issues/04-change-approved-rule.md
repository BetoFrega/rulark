# 04: Change an approved Rule without losing the current version

## Action and scope
MCP tool to change a Rule. On an approved Rule, the change creates a pending version and the approved one stays in effect for readers. The web app shows the pending × approved diff (sentence, examples and reason). Approving records the Delta between the two approved versions. The Rule page shows the history of approved versions and the Deltas.

## Expected output and done criteria
- [ ] Changing an approved RULE-001 through MCP: reading through MCP still returns the approved version, with a note that a pending version exists.
- [ ] The web app shows the diff and the pending status.
- [ ] Approving records the Delta; the history lists both approved versions.
- [ ] Changing a Rule that already has a pending version replaces the pending version (no queue).

## Validation
End-to-end test of create → approve → change → approve. Demo: the PO asks the agent to change a rule, sees the diff, approves and opens the history.

## References
Slice 1, acceptance 3, 4 and 5. ADR 0002.

## Prerequisites
03.

## Readiness
Blocked by 03.
