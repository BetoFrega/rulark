# 05: A person can have access to only some products of a space

## Action and scope
An administrator gives a role on one product, or invites a person to only some products. An administrator can also mark a product as restricted, so that only the people included in it and those who administer the whole space see it. Whoever does not see a product does not learn that it exists.

## Expected output and done criteria
- [x] The examples of these Rules hold, with those of RULARK-036 about a restricted product, of RULARK-040 about a role on only one product, and of RULARK-048 about an invite to only one product.
- [x] The fitness function of ticket 01 also runs as a guest of one product and as a member of the whole space left out of a restricted product, over every web route and MCP tool, including search, Areas, Deltas and refusal messages.
- [x] An administrator of one product cannot give access to another one, also when the request is sent by hand.
- [x] The page with the members does not show a role on a product, or its name, to a person who cannot see that product.
- [x] A product registered as restricted is never visible to the other members, not even for a moment.
- [x] The refusal of a repeated sentence never names a Rule of a product the person cannot see.

## Validation
Core, web and MCP tests on Node and inside the Workers runtime; axe on each new or changed page, in each state.

## References
[Slice 5](../../../docs/slices/slice-5.md), [ADR 0005](../../../docs/adr/0005-spaces-in-separate-schemas.md). Rules [036](https://rulark.frega.workers.dev/rules/RULARK-036), [040](https://rulark.frega.workers.dev/rules/RULARK-040), [041](https://rulark.frega.workers.dev/rules/RULARK-041), [042](https://rulark.frega.workers.dev/rules/RULARK-042), [048](https://rulark.frega.workers.dev/rules/RULARK-048), [061](https://rulark.frega.workers.dev/rules/RULARK-061).

## Prerequisites
04, and [slice 6](../../../docs/slices/slice-6.md), for the RULARK-040 example that connects one. The Rules above approved.

## Readiness
Built. Going back to a version of Rulark without this ticket shows every product to everyone in the space, and an invite to one product then gives access to the whole space. After a guest or a restricted product exists, fix forward instead.
