# 01: Withdrawals and changes say who and why

## Action and scope
Withdrawing a pending change requires a reason and records the GitHub login, over MCP and in the web app. Changing an approved Rule requires a reason for the change, which the reviewer sees and the approved version keeps. MCP tools learn the login of the signed-in person.

## Expected output and done criteria
- [x] The examples of RULARK-001, RULARK-002 and RULARK-012 hold.
- [x] An approval is refused when the reason for the change was replaced after the review.
- [x] Versions withdrawn before this ticket still show in the history.

## Validation
Core, MCP, sign-in and web tests on Node and inside the Workers runtime.

## References
[Slice 2](../../../docs/slices/slice-2.md). Slice 1 tickets 04 and 07.

## Prerequisites
None.

## Readiness
Done. Merged in PR 26.
