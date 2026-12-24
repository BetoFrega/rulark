# 03: The PO approves a Rule in the web app

## Action and scope
Local web app: list of Rules grouped by Area with status (pending / approved); Rule page with the pending sentence, examples and reason, and an Approve button. Approving makes the version immutable and records who approved and when. No MCP tool approves.

## Expected output and done criteria
- [x] A Rule created through MCP shows in the list as pending.
- [x] Clicking Approve makes it approved; reading through MCP returns the approved version.
- [x] Approving a Rule with no pending version changes nothing and says so.
- [x] Fitness function in CI: the MCP tool list has no tool that approves (done in 02).

## Validation
End-to-end test: create through MCP, approve in the web app, read through MCP. Demo: the PO opens the list, approves RULARK-001, and the agent reads the approved version.

## References
Slice 1, acceptance 1 and 2. Decision: approval only in the web app.

## Prerequisites
02.

## Readiness
Done.
