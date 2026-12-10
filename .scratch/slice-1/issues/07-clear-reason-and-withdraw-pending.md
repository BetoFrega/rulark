# 07: Clear the reason with null, and withdraw a pending change through MCP

## Action and scope
`change_rule` clears the reason only when it receives `reason: null`; an empty or blank reason is refused as blank text, like the sentence and each example. A new MCP tool withdraws the pending version of an approved Rule: readers stop getting the note that a pending version exists, and the withdrawn version stays in the history marked as withdrawn, like an approved version (ADR 0002, amendment of 2026-12-10). Withdrawing is a write, not an approval, so it belongs to MCP; a Discard button in the web app waits for web editing in a later slice.

## Expected output and done criteria
- [x] `change_rule` with `reason: null` clears the reason; `reason: ""` or only spaces returns a clear blank-text error, and `create_rule` refuses a blank reason the same way.
- [x] Withdrawing the pending version of an approved Rule leaves the approved version in effect, with no pending note on read.
- [x] The withdrawn version is kept and shown as withdrawn in the Rule's history in the web app.
- [x] Withdrawing when there is no pending version, on an unknown Rule, or on a Rule that was never approved returns a clear error.
- [x] Withdrawing and approving the same pending version at once: exactly one of them wins.
- [x] The fitness function still holds: no MCP tool approves.

## Validation
Core and MCP tests on Node and inside the Workers runtime; axe on the history with a withdrawn version.

## References
Decisions: Beto, 2026-12-10 (`null` clears; the agent may withdraw through MCP). Open questions of PR 11. Ticket 04.

## Prerequisites
04.

## Readiness
Done.
