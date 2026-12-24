# 02: Ask and answer questions on a version

## Action and scope
A signed-in person questions the pending or the approved version of a Rule and answers open questions, over MCP, in the Rule list and on the Rule page. Changing a questioned pending version keeps it in the history as replaced.

## Expected output and done criteria
- [x] The examples of RULARK-013, RULARK-014 and RULARK-015 hold.
- [x] Sending the same question or answer twice, as a double click or a retry does, records it once.
- [x] The database refuses to change a replaced version.

## Validation
Core, MCP and web tests; axe on the list and the Rule page with open and answered questions.

## References
[Slice 2](../../../docs/slices/slice-2.md).

## Prerequisites
01.

## Readiness
Done. Merged in PR 26.
