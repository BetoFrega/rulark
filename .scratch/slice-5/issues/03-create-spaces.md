# 03: A person creates a space and works in it alone

## Action and scope
A signed-in person creates a space from the web app, after reading where the data is kept and who can read it, switches between their spaces, and renames the ones they administer. A person can have one free space among those they created. Each space accepts up to 100 active Rules, and a repository connects in only one space.

## Expected output and done criteria
- [ ] The examples of these Rules hold.
- [ ] The README tells another team how to run its own Rulark with sign-in, and the notice links to it.
- [ ] Creating a space needs no deploy, and the Worker's database role can create spaces only through the database function of ADR 0005.
- [ ] Before a second space exists, a migration drops the views in `public` that the server from before spaces used, and `scripts/undo-spaces.sql` goes with them. A query that forgets the space then fails instead of reaching the first one.
- [ ] A creation that fails halfway leaves no space behind.
- [ ] Two agents creating Rules at the same time cannot take a space past its limit.
- [ ] Two requests at the same time cannot give a person a second free space.
- [ ] Rulark keeps who created each space and its plan.
- [ ] The operator can raise the limit of one space; the README says how.

## Validation
Core, web and MCP tests on Node and inside the Workers runtime; axe on the new pages.

## References
[Slice 5](../../../docs/slices/slice-5.md), [ADR 0005](../../../docs/adr/0005-spaces-in-separate-schemas.md). Rules [049](https://rulark.frega.workers.dev/rules/RULARK-049), [050](https://rulark.frega.workers.dev/rules/RULARK-050), [051](https://rulark.frega.workers.dev/rules/RULARK-051), [052](https://rulark.frega.workers.dev/rules/RULARK-052), [053](https://rulark.frega.workers.dev/rules/RULARK-053), [059](https://rulark.frega.workers.dev/rules/RULARK-059), [088](https://rulark.frega.workers.dev/rules/RULARK-088).

## Prerequisites
02 and 11. The Rules above approved. RULARK-053 also needs [slice 6](../../../docs/slices/slice-6.md).

## Readiness
Blocked by 02, 11 and [slice 6](../../../docs/slices/slice-6.md).
