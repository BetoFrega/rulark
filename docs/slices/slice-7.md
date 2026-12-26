# Slice 7: A space is administered in one place

Status: accepted (2026-12-25) · Decided by: Beto Frega, who chose a page per product and approved RULARK-109 to RULARK-111 and RULARK-113 · Waits for: ticket [05](../../.scratch/slice-5/issues/05-roles-on-a-product.md) of slice 5

## Usable result
An administrator opens Settings from any page, sees the members, the space and each product, and on the page of a product reads who can do what there and changes it.

## Scope
The Rules are the contract; read them in Rulark.

| Ticket | Rules |
| --- | --- |
| [01](../../.scratch/slice-7/issues/01-settings.md): Settings, with a page for each product | [109](https://rulark.frega.dev/rules/RULARK-109), [110](https://rulark.frega.dev/rules/RULARK-110), [111](https://rulark.frega.dev/rules/RULARK-111), [113](https://rulark.frega.dev/rules/RULARK-113) |

## Out of this slice
A panel for the operator of a Rulark; renaming and deleting a space (tickets 03 and 08 of slice 5); paid plans and referrals.

## Assumptions
The Rules do not cover these cases. Each is easy to change.

- The addresses `/members` and `/products` redirect to their pages in Settings.
- The theme, sign-out and other actions that belong to the person, not to a space, stay in the menu under their login.
- The page of the space shows its name until renaming and deleting exist.
- Settings opens on members and invites. `/products` goes to the page of the first product, or to the form that registers one.
- A person in several spaces reaches the Settings of the space of the Rule they are reading. There is no space switcher.
- Registering a product ([RULARK-079](https://rulark.frega.dev/rules/RULARK-079)) is offered in Settings, beside the list of products, to the role that [RULARK-040](https://rulark.frega.dev/rules/RULARK-040) gives it to.

## Exposure
No flag. Merging to `main` updates Rulark's own Rulark.
