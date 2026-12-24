# 04: List, take and release Deltas

## Action and scope
Through MCP, agents list the Deltas nobody took, take one and release one with a reason. The web list and the Rule page show who holds each Delta; the Rule page also shows who released it and why. The plugin's skills teach agents the tools of this slice.

## Expected output and done criteria
- [x] The examples of RULARK-005 to RULARK-011 hold.
- [x] Two agents taking the same Delta at once: one gets it, the other is told who did.
- [x] Taking names the version the agent read, so an approval in between is not taken unseen.
- [x] The plugin's skills and version cover the new tools.

## Validation
Core, MCP and web tests; axe on the Rule page with taken and released Deltas.

## References
[Slice 2](../../../docs/slices/slice-2.md).

## Prerequisites
01.

## Readiness
Done. Merged in PR 26.
