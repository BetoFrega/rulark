# 02: Each member does only what their roles in the space allow

## Action and scope
A member of a space has any combination of the roles Writes, Approves, Builds and Administers, or none. The core checks the role on each action, so the web app and MCP refuse the same things. A page lists the members with their roles, who gave each one and when, and lets an administrator change them.

## Expected output and done criteria
- [ ] The examples of these Rules hold, except joining through an invite and leaving a space, which are ticket 04, and restricted products and roles on only one product, which are ticket 05.
- [ ] A test goes through every action of the core with each role alone and with none, and fails when a new action has no role assigned.
- [ ] The web app hides what a person cannot do, and the server refuses it anyway.
- [ ] The plugin's skills and version tell agents what to do when a role is missing.

## Validation
Core, web and MCP tests on Node and inside the Workers runtime; axe on the members page.

## References
[Slice 5](../../../docs/slices/slice-5.md), [ADR 0005](../../../docs/adr/0005-spaces-in-separate-schemas.md). Rules [011](https://rulark.frega.workers.dev/rules/RULARK-011), [030](https://rulark.frega.workers.dev/rules/RULARK-030), [036](https://rulark.frega.workers.dev/rules/RULARK-036), [037](https://rulark.frega.workers.dev/rules/RULARK-037), [038](https://rulark.frega.workers.dev/rules/RULARK-038), [039](https://rulark.frega.workers.dev/rules/RULARK-039), [040](https://rulark.frega.workers.dev/rules/RULARK-040), [043](https://rulark.frega.workers.dev/rules/RULARK-043), [044](https://rulark.frega.workers.dev/rules/RULARK-044), [062](https://rulark.frega.workers.dev/rules/RULARK-062).

## Prerequisites
01, and the delivery that connects repositories, planned right after slice 4, for the RULARK-040 example that disconnects one. The Rules above approved.

## Readiness
Blocked by 01 and the delivery that connects repositories.
