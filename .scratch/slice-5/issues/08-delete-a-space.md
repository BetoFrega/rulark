# 08: An administrator deletes a space

## Action and scope
An administrator asks to delete a space and confirms by email. The space is frozen for 7 days, in which any administrator can cancel, and is then erased. Deleting it earlier takes its name and a second email.

## Expected output and done criteria
- [ ] The examples of these Rules hold.
- [ ] A frozen space refuses every core action that changes data, and evidence from its repository's CI.
- [ ] The database role of the Worker erases a space only through a database function, which refuses a space whose deletion is not due or confirmed.
- [ ] The confirmation links work once, only for the person who asked, and expire after one hour.
- [ ] A deletion that fails halfway is finished by the next run, and never touches another space.
- [ ] A Rulark without an email service does not offer to delete a space, and the README gives the operator a command for it.

## Validation
Core and web tests on Node and inside the Workers runtime, with a controlled clock and a fake email service; axe on the new pages. On the deployed Rulark, delete only a space created for the test.

## References
[Slice 5](../../../docs/slices/slice-5.md), [ADR 0005](../../../docs/adr/0005-spaces-in-separate-schemas.md). Rules [054](https://rulark.frega.workers.dev/rules/RULARK-054), [055](https://rulark.frega.workers.dev/rules/RULARK-055), [056](https://rulark.frega.workers.dev/rules/RULARK-056), [057](https://rulark.frega.workers.dev/rules/RULARK-057), [058](https://rulark.frega.workers.dev/rules/RULARK-058).

## Prerequisites
03 and 04. The Rules above approved.

## Readiness
Blocked by 03 and 04.
