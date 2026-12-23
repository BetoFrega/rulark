# 05: An agent records the pull request that builds a Delta it took

## Action and scope
An MCP tool records which pull request builds a taken Delta. The version that Delta ends at shows Merged once the evidence sent by the CI has that pull request as merged. The plugin's `build-from-rules` skill teaches agents to write the Implements line, to record the pull request, and to name the Rule and version in tests.

## Expected output and done criteria
- [ ] The examples of RULE-021 hold.
- [ ] Recording a pull request for a Delta nobody holds is refused with a clear error.
- [ ] The plugin's skills and version cover the new tool and the Implements line.

## Validation
Core and MCP tests on Node and inside the Workers runtime.

## References
[Slice 3](../../../docs/slices/slice-3.md), [ADR 0004](../../../docs/adr/0004-status-evidence-from-ci.md).

## Prerequisites
01. RULE-021 approved.

## Readiness
Blocked by 01. Also waits on Beto Frega to approve RULE-021.
