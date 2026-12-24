# 07: One person or space cannot stop Rulark for the others

## Action and scope
Each person has a limit of requests per minute, shared by the web app and their agents. The operator blocks and unblocks a person or a space with a command, without a deploy.

## Expected output and done criteria
- [ ] The examples of these Rules hold.
- [ ] A refused request stops before the query it asked for.
- [ ] The README has the commands to block and unblock.

## Validation
Web and MCP tests on Node and inside the Workers runtime.

## References
[Slice 5](../../../docs/slices/slice-5.md), [ADR 0005](../../../docs/adr/0005-spaces-in-separate-schemas.md). Rules [033](https://rulark.frega.workers.dev/rules/RULE-033), [034](https://rulark.frega.workers.dev/rules/RULE-034), [035](https://rulark.frega.workers.dev/rules/RULE-035).

## Prerequisites
03. The Rules above approved.

## Readiness
Blocked by 03.
