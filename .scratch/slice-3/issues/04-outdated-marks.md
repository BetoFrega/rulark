# 04: A mark for an older version shows as Outdated

## Action and scope
When a Rule's approved version is newer than the version of one of its marks, that mark keeps the older version and shows as Outdated, on the Rule list, on the Rule page and in the MCP tools that read Rules.

## Expected output and done criteria
- [x] The examples of RULARK-026 hold for every mark already built.
- [x] Outdated is told by text, so it does not depend on color.

## Validation
Core, web and MCP tests; axe on the list and the Rule page with Outdated marks.

## References
[Slice 3](../../../docs/slices/slice-3.md).

## Prerequisites
01. RULARK-026 approved.

## Readiness
Done. The marks of RULARK-001 to RULARK-027 read back on https://rulark.frega.workers.dev on 2026-12-23, after pull request 30.
