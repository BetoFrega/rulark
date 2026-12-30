# 13: The operator replaces the master key without closing a space

## Action and scope
Move the key of every space from one master key to another ([ADR 0006](../../../docs/adr/0006-encrypted-text-per-space.md)). The text is not encrypted again.

## Expected output and done criteria
- [x] The README has the steps, and no step shows a key.
- [x] While Workers with the settings of two consecutive steps answer, every space opens with both, and none moves a key back to the former master key.
- [x] Before the former master key is removed, the Worker's log says that the new one alone opens the key of every space, also of those that nobody opened meanwhile.
- [x] A backup from before still opens with the former master key.

## Validation
A test runs the steps with the settings of consecutive steps taking turns, up to the removal of the former master key.

## References
[Slice 5](../../../docs/slices/slice-5.md), [ADR 0006](../../../docs/adr/0006-encrypted-text-per-space.md).

## Prerequisites
Ticket 11 deployed.

## Readiness
Built. The key in production was not replaced.
