# 04: Remove the trigger that serves the previous Worker

## Action and scope
The slice 4 migration creates the trigger `rules_from_previous_server`, so the Worker from before products can create Rules while the new one is not live. Once the new Worker is live, nothing uses it: a migration drops the trigger and its function.

## Expected output and done criteria
- [ ] The trigger and its function are gone, and the test that covers them is removed.

## Validation
`npm run check`.

## References
[Slice 4](../../../docs/slices/slice-4.md).

## Prerequisites
The Worker with products is live on https://rulark.frega.workers.dev.

## Readiness
Blocked by the deploy of 01, 02 and 03.
