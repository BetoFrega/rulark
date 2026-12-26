# 01: A space is administered in Settings, with a page for each product

## Action and scope
The pages of members and products become one Settings place with a side navigation: members and invites, the space, and one page for each product the person sees. The page of a product holds its name and prefix, its repository, its restriction, the people who can see it with their roles, and the values for a GitHub autolink.

## Expected output and done criteria
- [x] The examples of RULARK-109, RULARK-110, RULARK-111 and RULARK-113 hold.
- [x] Every action that the pages of members and products offer before this ticket is offered in Settings, to the same roles.
- [x] Neither the navigation nor any page names a product to a person who cannot see it.
- [x] `/members` and `/products` redirect to their pages in Settings.
- [x] Settings works on a narrow screen and with the keyboard, and passes axe.

## Validation
Web tests on Node and inside the Workers runtime, as an administrator, as a member without a role and as a member left out of a restricted product; axe on each page.

## References
[Slice 7](../../../docs/slices/slice-7.md). Rules [109](https://rulark.frega.dev/rules/RULARK-109), [110](https://rulark.frega.dev/rules/RULARK-110), [111](https://rulark.frega.dev/rules/RULARK-111), [113](https://rulark.frega.dev/rules/RULARK-113). [Prototypes](https://claude.ai/artifact/6vwXbmjSAaj4n1VpDqTmtT), option C (private to the maintainer).

## Prerequisites
Ticket [05](../../slice-5/issues/05-roles-on-a-product.md) of slice 5 merged to `main`: it changes the pages that this ticket moves.

## Readiness
Built on the branch of slice-5 05. Merges after it.
