# Slice 5: Anyone can create a space and bring their team

Status: accepted (2026-12-24) · Waits for: slice 4, and [slice 6](slice-6.md), which connects repositories · Architecture: [ADR 0005](../adr/0005-spaces-in-separate-schemas.md) and [ADR 0006](../adr/0006-encrypted-text-per-space.md)

## Usable result
A person who never used Rulark signs in with GitHub, creates a space, registers a product and invites the team. The PO writes and approves, the tech lead builds, a client only reads and asks, and another team on the same Rulark sees none of it.

## Scope
The Rules are the contract; read them in Rulark. This table says which ticket builds each one.

| Ticket | Rules |
| --- | --- |
| [01](../../.scratch/slice-5/issues/01-first-space.md): Rulark's products live in a space that only its members reach | [028](https://rulark.frega.workers.dev/rules/RULARK-028) |
| [02](../../.scratch/slice-5/issues/02-roles-on-a-space.md): Each member does only what their roles in the space allow | [011](https://rulark.frega.workers.dev/rules/RULARK-011), [030](https://rulark.frega.workers.dev/rules/RULARK-030), [036](https://rulark.frega.workers.dev/rules/RULARK-036), [037](https://rulark.frega.workers.dev/rules/RULARK-037), [038](https://rulark.frega.workers.dev/rules/RULARK-038), [039](https://rulark.frega.workers.dev/rules/RULARK-039), [040](https://rulark.frega.workers.dev/rules/RULARK-040), [043](https://rulark.frega.workers.dev/rules/RULARK-043), [044](https://rulark.frega.workers.dev/rules/RULARK-044), [062](https://rulark.frega.workers.dev/rules/RULARK-062) |
| [03](../../.scratch/slice-5/issues/03-create-spaces.md): A person creates a space and works in it alone | [049](https://rulark.frega.workers.dev/rules/RULARK-049), [050](https://rulark.frega.workers.dev/rules/RULARK-050), [051](https://rulark.frega.workers.dev/rules/RULARK-051), [052](https://rulark.frega.workers.dev/rules/RULARK-052), [053](https://rulark.frega.workers.dev/rules/RULARK-053), [059](https://rulark.frega.workers.dev/rules/RULARK-059) |
| [04](../../.scratch/slice-5/issues/04-invites.md): An administrator invites a person by email or with a link | [031](https://rulark.frega.workers.dev/rules/RULARK-031), [032](https://rulark.frega.workers.dev/rules/RULARK-032), [045](https://rulark.frega.workers.dev/rules/RULARK-045), [046](https://rulark.frega.workers.dev/rules/RULARK-046), [047](https://rulark.frega.workers.dev/rules/RULARK-047), [048](https://rulark.frega.workers.dev/rules/RULARK-048); the examples about joining and leaving of [036](https://rulark.frega.workers.dev/rules/RULARK-036), [043](https://rulark.frega.workers.dev/rules/RULARK-043) and [044](https://rulark.frega.workers.dev/rules/RULARK-044) |
| [05](../../.scratch/slice-5/issues/05-roles-on-a-product.md): A person can have access to only some products of a space | [041](https://rulark.frega.workers.dev/rules/RULARK-041), [042](https://rulark.frega.workers.dev/rules/RULARK-042), [061](https://rulark.frega.workers.dev/rules/RULARK-061); the examples about single and restricted products of [036](https://rulark.frega.workers.dev/rules/RULARK-036), [040](https://rulark.frega.workers.dev/rules/RULARK-040) and [048](https://rulark.frega.workers.dev/rules/RULARK-048) |
| [06](../../.scratch/slice-5/issues/06-agent-spaces.md): A person chooses which spaces an agent reaches | [029](https://rulark.frega.workers.dev/rules/RULARK-029) |
| [07](../../.scratch/slice-5/issues/07-limits-and-blocking.md): One person or space cannot stop Rulark for the others | [033](https://rulark.frega.workers.dev/rules/RULARK-033), [034](https://rulark.frega.workers.dev/rules/RULARK-034), [035](https://rulark.frega.workers.dev/rules/RULARK-035) |
| [08](../../.scratch/slice-5/issues/08-delete-a-space.md): An administrator deletes a space | [054](https://rulark.frega.workers.dev/rules/RULARK-054), [055](https://rulark.frega.workers.dev/rules/RULARK-055), [056](https://rulark.frega.workers.dev/rules/RULARK-056), [057](https://rulark.frega.workers.dev/rules/RULARK-057), [058](https://rulark.frega.workers.dev/rules/RULARK-058) |
| [09](../../.scratch/slice-5/issues/09-quota-warning.md): The operator hears before the database quota ends | None: it protects the operation, not a behavior of the product |
| [10](../../.scratch/slice-5/issues/10-open-sign-up.md): Anyone with a GitHub account can use Rulark | [003](https://rulark.frega.workers.dev/rules/RULARK-003) |
| [11](../../.scratch/slice-5/issues/11-encrypt-text.md): Reading the database does not show the text of a space | [073](https://rulark.frega.workers.dev/rules/RULARK-073) |
| [12](../../.scratch/slice-5/issues/12-remove-first-encryption.md): Settled versions are unchangeable again, and the code that encrypted the existing text is gone | None |
| [13](../../.scratch/slice-5/issues/13-replace-master-key.md): The operator replaces the master key without closing a space | None |

01 comes first, then 02 and 11. 03 starts after both, and 06 and 07 after 03. 04 starts after 02, and 05 after 04. 08 needs 03 and 04. 09 can start at any time. 10 is last. 12 starts when 11 has encrypted the text in production, and 13 after 11. 01 and 11 need only slice 4; the examples of 02, 03 and 05 about connected repositories need [slice 6](slice-6.md).

## Out of this slice
Billing and paid plans; groups inside a space; sign-in with anything but GitHub; moving Rules or products between spaces; managing people through an agent; separate databases per space.

## Assumptions
The Rules do not cover these cases. Each is easy to change.

- The Rules that say "a signed-in person" (RULARK-002, RULARK-013, RULARK-015 to RULARK-019, RULARK-078 and RULARK-079) keep their text. The role each action needs comes from RULARK-036 to RULARK-040 and RULARK-062.
- No two products share a prefix or the idempotency key of a Rule. When a product that the person cannot see holds the one they ask for, the refusal says that it is taken, and does not name that product (RULARK-042).
- Questions are numbered across the space, so gaps in the numbers can show a person that there is activity they cannot see, and no name or text of it.
- A pending Rule counts as active, as in the Rule list today.
- The operator of Rulark Cloud raises the limit of a person's free space with a bonus of extra Rules.
- A person with the Administers role on the whole space renames it, in the web app.
- The confirmation links that delete a space expire after one hour.
- A Rulark without an email service does not offer to delete a space; its operator does it with a command.
- A space that stops being frozen or blocked does not receive the CI evidence it refused meanwhile; the next push to `main` sends it.

## Exposure
A pull request marked ready merges on its own once its review passes. Each merge to `main` updates Rulark's own Rulark, and the allowlist keeps everyone else out until ticket 10. Putting the allowlist back closes it again, without losing data.
