# 03: Set a Rule aside in the icebox or the archive, and bring it back

## Action and scope
A never-approved Rule moves to the icebox or the archive and back, with a required reason, over MCP, in the Rule list and on the Rule page. The list has a section for each. The Rule page shows every move.

## Expected output and done criteria
- [x] The examples of RULARK-016, RULARK-017, RULARK-018 and RULARK-019 hold.
- [x] `list_rules` returns active Rules unless the agent asks for the icebox or the archived ones.
- [x] Sending the same move twice, as a double click or a retry does, records it once.

## Validation
Core, MCP and web tests; axe on the list with Rules in all four sections.

## References
[Slice 2](../../../docs/slices/slice-2.md).

## Prerequisites
02.

## Readiness
Done. Merged in PR 26.
