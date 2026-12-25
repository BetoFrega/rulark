# 11: Reading the database does not show the text of a space

## Action and scope
Rulark encrypts the text that people write in a space with that space's key, as [ADR 0006](../../../docs/adr/0006-encrypted-text-per-space.md) decides, and encrypts the text it already has.

## Expected output and done criteria
- [x] The examples of RULARK-073 hold.
- [x] A fitness function writes a known text in every field where people write, reads every column of the space's schema directly, and fails when it finds that text or meets a text column that is neither encrypted nor listed as readable.
- [x] Every Rule, version, question, answer and reason reads the same after the existing text is encrypted, and outside the work that encrypts it the database refuses to change an approved, withdrawn or replaced version ([ticket 12](12-remove-first-encryption.md) removes that exception).
- [x] A Rule that repeats a sentence in its Area is still refused, also when two agents send it at the same time.
- [x] The Worker encrypts the existing text, because the migration step has no master key. It reads both forms until no readable text is left, and stopping halfway loses nothing.
- [x] A missing or wrong master key stops the app with a clear message, and never stores readable text.
- [x] The README says how to create the master key without showing it, keep a copy and restore from it. [Ticket 13](13-replace-master-key.md) replaces it.
- [ ] The CPU time of the Rule list is measured on the deployed Worker after its text is encrypted. Before that, the numbers leave room: in the 6 days up to 2026-12-25 the Worker answered 10,895 requests with a 99th percentile of 152 ms and none was stopped for CPU, so the 10 ms of Workers Free do not apply ([limits](https://developers.cloudflare.com/workers/platform/limits/)). Opening all 790 texts of the versions in production takes about 60 ms of CPU on Node.

## Validation
Core, web and MCP tests on Node and inside the Workers runtime. Rehearse encrypting the existing text on a copy of the production data before changing production; the copy never enters the repository. The rehearsal uses a test key. On 2026-12-25 the operator decided to encrypt without first checking that the kept copy of the master key is the one in the Worker: if it is not, losing the Worker's secret loses the text. [Ticket 13](13-replace-master-key.md) closes that risk when the operator keeps the new key before setting it.

## References
[Slice 5](../../../docs/slices/slice-5.md), [ADR 0006](../../../docs/adr/0006-encrypted-text-per-space.md), [ADR 0005](../../../docs/adr/0005-spaces-in-separate-schemas.md). Rules [073](https://rulark.frega.workers.dev/rules/RULARK-073).

## Prerequisites
01. RULARK-073 approved. The operator creates the master key and keeps its copy.

## Readiness
Ready.
