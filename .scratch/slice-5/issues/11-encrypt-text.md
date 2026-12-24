# 11: Reading the database does not show the text of a space

## Action and scope
Rulark encrypts the text that people write in a space with that space's key, as [ADR 0006](../../../docs/adr/0006-encrypted-text-per-space.md) decides, and encrypts the text it already has.

## Expected output and done criteria
- [ ] The examples of RULE-073 hold.
- [ ] A fitness function writes a known text in every field where people write, reads every column of the space's schema directly, and fails when it finds that text or meets a text column that is neither encrypted nor listed as readable.
- [ ] Every Rule, version, question, answer and reason reads the same after the existing text is encrypted, and the database again refuses to change an approved, withdrawn or replaced version.
- [ ] A Rule that repeats a sentence in its Area is still refused, also when two agents send it at the same time.
- [ ] A missing or wrong master key stops the app with a clear message, and never stores readable text.
- [ ] The README says how to create the master key without showing it, keep a copy, restore from it and replace it.
- [ ] The CPU time of the Rule list with 100 Rules on the deployed Worker is measured and within the limit of its plan.

## Validation
Core, web and MCP tests on Node and inside the Workers runtime. Rehearse encrypting the existing text on a copy of the production data, and restore that copy with the kept master key before changing production; the copy never enters the repository.

## References
[Slice 5](../../../docs/slices/slice-5.md), [ADR 0006](../../../docs/adr/0006-encrypted-text-per-space.md), [ADR 0005](../../../docs/adr/0005-spaces-in-separate-schemas.md). Rules [073](https://rulark.frega.workers.dev/rules/RULE-073).

## Prerequisites
01. RULE-073 approved. The operator creates the master key and keeps its copy.

## Readiness
Blocked by 01.
