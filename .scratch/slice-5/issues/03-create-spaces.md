# 03: A person creates a space and works in it alone

## Action and scope
A signed-in person creates a space from the web app, after reading where the data is kept and who can read it, switches between their spaces, and renames the ones they administer. Each space accepts up to 100 active Rules, and a repository connects in only one space.

## Expected output and done criteria
- [ ] The examples of these Rules hold.
- [ ] The README tells another team how to run its own Rulark with sign-in, and the notice links to it.
- [ ] Creating a space needs no deploy, and the Worker's database role can create spaces only through the database function of ADR 0005.
- [ ] A creation that fails halfway leaves no space behind.
- [ ] Two agents creating Rules at the same time cannot take a space past its limit.
- [ ] The operator can raise the limit of one space; the README says how.

## Validation
Core, web and MCP tests on Node and inside the Workers runtime; axe on the new pages.

## References
[Slice 5](../../../docs/slices/slice-5.md), [ADR 0005](../../../docs/adr/0005-spaces-in-separate-schemas.md). Rules [049](https://rulark.frega.workers.dev/rules/RULE-049), [050](https://rulark.frega.workers.dev/rules/RULE-050), [051](https://rulark.frega.workers.dev/rules/RULE-051), [052](https://rulark.frega.workers.dev/rules/RULE-052), [053](https://rulark.frega.workers.dev/rules/RULE-053), [059](https://rulark.frega.workers.dev/rules/RULE-059).

## Prerequisites
02 and 11. The Rules above approved. RULE-053 also needs the delivery that connects repositories, planned right after slice 4.

## Readiness
Blocked by 02, 11 and the delivery that connects repositories.
