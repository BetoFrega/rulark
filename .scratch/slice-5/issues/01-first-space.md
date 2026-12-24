# 01: Rulark's products live in a space that only its members reach

## Action and scope
Rulark keeps each space's products, Rules, questions, Deltas and marks in the space's own PostgreSQL schema, as [ADR 0005](../../../docs/adr/0005-spaces-in-separate-schemas.md) decides. The existing products move to a first space, whose members are the people who could already sign in. Every web route and MCP tool finds the caller's space before it reads or writes.

## Expected output and done criteria
- [x] The examples of RULARK-028 hold.
- [x] Before any data moves, a test through the deployed Hyperdrive and Neon switches role and schema inside a transaction, and creates a space with a database function that works as the one of ADR 0005. It passed on 2026-12-24 ([#44](https://github.com/BetoFrega/rulark/pull/44)).
- [x] Every id, version, question, move, take and mark that existed before the migration reads the same after it.
- [x] While a transaction is in one space, PostgreSQL shows and changes no row of another space, and refuses an insert there.
- [x] The database still refuses to change an approved, withdrawn or replaced version, in every space.
- [x] Each deploy applies the migrations to the shared schema and to every space, and a failure in one of them stops the deploy.
- [x] `npm run deploy` migrates before it publishes, so the Worker already in production keeps working on the migrated database, also when publishing fails.
- [x] A fitness function requests every web route and calls every MCP tool as a person outside the space, and fails when a new route or tool is not covered.
- [x] The Node entries, without sign-in, work in one local space.

## Validation
Core, web and MCP tests on Node and inside the Workers runtime, with two spaces. Rehearse the migration, and the way back, on a database with rows in every table and compare it before and after. The migration itself compares the production rows, and undoes everything on a difference.

## References
[Slice 5](../../../docs/slices/slice-5.md), [ADR 0005](../../../docs/adr/0005-spaces-in-separate-schemas.md). Rules [028](https://rulark.frega.workers.dev/rules/RULARK-028).

## Prerequisites
Slice 4 merged. RULARK-028 approved.

## Readiness
Blocked by slice 4.
