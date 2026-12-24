# 01: Rulark's products live in a space that only its members reach

## Action and scope
Rulark keeps each space's products, Rules, questions, Deltas and marks in the space's own PostgreSQL schema, as [ADR 0005](../../../docs/adr/0005-spaces-in-separate-schemas.md) decides. The existing products move to a first space, whose only member is Rulark's operator. Every web route and MCP tool finds the caller's space before it reads or writes.

## Expected output and done criteria
- [ ] The examples of RULARK-028 hold.
- [ ] Before any data moves, a test through the deployed Hyperdrive and Neon switches role and schema inside a transaction, and creates a space with the database function of ADR 0005.
- [ ] Every id, version, question, move, take and mark that existed before the migration reads the same after it.
- [ ] With the database role of one space, a query on another space's tables is refused by PostgreSQL.
- [ ] The database still refuses to change an approved, withdrawn or replaced version, in every space.
- [ ] Each deploy applies the migrations to the shared schema and to every space, and a failure in one of them stops the deploy.
- [ ] `npm run deploy` migrates before it publishes, so the Worker already in production keeps working on the migrated database, also when publishing fails.
- [ ] A fitness function requests every web route and calls every MCP tool as a person outside the space, and fails when a new route or tool is not covered.
- [ ] The Node entries, without sign-in, work in one local space.

## Validation
Core, web and MCP tests on Node and inside the Workers runtime, with two spaces. Rehearse the migration on a copy of the production data and compare it before and after; that copy never enters the repository.

## References
[Slice 5](../../../docs/slices/slice-5.md), [ADR 0005](../../../docs/adr/0005-spaces-in-separate-schemas.md). Rules [028](https://rulark.frega.workers.dev/rules/RULARK-028).

## Prerequisites
Slice 4 merged. RULARK-028 approved.

## Readiness
Blocked by slice 4.
