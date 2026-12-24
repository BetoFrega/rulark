# 06: A person chooses which spaces an agent reaches

## Action and scope
The page where a person authorizes an agent lists their spaces, with none ticked. The authorization keeps the choice, and every MCP call checks it. A page lists the authorized agents with their spaces and lets the person cancel an authorization.

## Expected output and done criteria
- [ ] The examples of RULARK-029 hold.
- [ ] The page does not let the person authorize an agent without ticking a space.
- [ ] Canceling an authorization refuses the agent's next call.
- [ ] Authorizations made before this ticket stop working and ask for a new one, instead of reaching every space.
- [ ] A first use of Claude Code with a new account is checked end to end on the deployed Rulark.

## Validation
Web and MCP tests on Node and inside the Workers runtime, with a real MCP client; axe on both pages. Better Auth's `consentReferenceId` is the candidate for keeping the choice; confirm it before building on it.

## References
[Slice 5](../../../docs/slices/slice-5.md), [ADR 0005](../../../docs/adr/0005-spaces-in-separate-schemas.md). Rules [029](https://rulark.frega.workers.dev/rules/RULARK-029).

## Prerequisites
03. RULARK-029 approved.

## Readiness
Blocked by 03.
