# 12: Settled versions are unchangeable again, and the code that encrypted the existing text is gone

## Action and scope
[Ticket 11](11-encrypt-text.md) encrypts the text from before encryption after responses, and lets the transaction that does it replace the readable text of a settled version. Both are needed only until no readable text is left.

## Expected output and done criteria
- [x] Before the change, a query on the deployed database finds no readable text in any space. The Worker's log does not show it: `texts.encrypted` reports progress, also when another space failed in the same batch.
- [x] `src/core/encrypt-texts.ts`, its call in `src/entry/worker.ts` and their tests are gone.
- [x] A space migration refuses to run while a space has readable text, except in a Rulark without accounts, which keeps its text readable (ADR 0006, point 6), and then puts back the trigger that refuses every change to an approved, withdrawn or replaced version.
- [x] Point 7 of [ADR 0006](../../../docs/adr/0006-encrypted-text-per-space.md) says that the exception ended.

## Validation
A test migrates a database with encrypted text, and another shows the migration refusing one with readable text.

## References
[Slice 5](../../../docs/slices/slice-5.md), [ADR 0006](../../../docs/adr/0006-encrypted-text-per-space.md), [ADR 0002](../../../docs/adr/0002-architecture-slice-1.md).

## Prerequisites
Ticket 11 deployed, and its text encrypted in production.

## Readiness
Built. The query of 2026-12-25 found no readable text in production.
