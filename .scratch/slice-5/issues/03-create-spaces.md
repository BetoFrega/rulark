# 03: A person creates a space and works in it alone

## Action and scope
A signed-in person creates a space from the web app, after reading where the data is kept and who can read it, switches between their spaces, and renames the ones they administer. Each space accepts up to 100 active Rules, and a repository connects in only one space.

## Expected output and done criteria
- [ ] The examples of these Rules hold.
- [ ] The README tells another team how to run its own Rulark with sign-in, and the notice links to it.
- [ ] Creating a space needs no deploy, and the Worker's database role can create spaces only through the database function of ADR 0005.
- [ ] Before a second space exists, the shared schema keeps each connected repository in one product of one space. A test with two spaces connects the same repository by its name, in another letter case, and by its GitHub id after a rename, and connects it in the second space once the first one disconnects it.
- [ ] A creation that fails halfway leaves no space behind.
- [ ] The core receives the limit of a space from the Worker's entry, so what only Rulark Cloud limits stays in `src/cloud` ([ADR 0008](../../../docs/adr/0008-cloud-code-in-its-own-folder.md)). Whether a hosted Rulark has a limit follows RULARK-052 until [CLOUD-003](https://rulark.frega.dev/rules/CLOUD-003), which gives it none, is approved and replaces it.
- [ ] Two agents creating Rules at the same time cannot take a space past its limit.
- [ ] The operator can raise the limit of one space; the README says how.
- [ ] The forms of the Members page say which space they are for, and Rulark refuses one sent for another space. Without it, sending "Leave" twice leaves two spaces.

## Validation
Core, web and MCP tests on Node and inside the Workers runtime; axe on the new pages.

## References
[Slice 5](../../../docs/slices/slice-5.md), [ADR 0005](../../../docs/adr/0005-spaces-in-separate-schemas.md), [ADR 0008](../../../docs/adr/0008-cloud-code-in-its-own-folder.md). Rules [049](https://rulark.frega.workers.dev/rules/RULARK-049), [050](https://rulark.frega.workers.dev/rules/RULARK-050), [051](https://rulark.frega.workers.dev/rules/RULARK-051), [052](https://rulark.frega.workers.dev/rules/RULARK-052), [053](https://rulark.frega.workers.dev/rules/RULARK-053), [059](https://rulark.frega.workers.dev/rules/RULARK-059).

## Prerequisites
02 and 11. The Rules above approved. RULARK-053 also needs [slice 6](../../../docs/slices/slice-6.md).

## Readiness
Blocked by 02 and 11.
