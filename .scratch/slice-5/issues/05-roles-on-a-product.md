# 05: A person can have access to only some products of a space

## Action and scope
An administrator gives a role on one product, or invites a person to only some products. That person does not learn that the other products exist.

## Expected output and done criteria
- [ ] The examples of these Rules hold.
- [ ] The fitness function of ticket 01 also runs as a guest of one product, over every web route and MCP tool, including search, Areas, Deltas and refusal messages.
- [ ] An administrator of one product cannot give access to another one, also when the request is sent by hand.
- [ ] The refusal of a repeated sentence never names a Rule of a product the person cannot see.

## Validation
Core, web and MCP tests on Node and inside the Workers runtime.

## References
[Slice 5](../../../docs/slices/slice-5.md), [ADR 0005](../../../docs/adr/0005-spaces-in-separate-schemas.md). Rules [041](https://rulark.frega.workers.dev/rules/RULE-041), [042](https://rulark.frega.workers.dev/rules/RULE-042).

## Prerequisites
04. The Rules above approved.

## Readiness
Blocked by 04.
