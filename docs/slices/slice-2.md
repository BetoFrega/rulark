# Slice 2: Deltas without a tracker

Status: accepted · Decided by: Beto Frega, who approved [RULARK-001 to RULARK-019](https://rulark.frega.workers.dev/) on 2026-12-22 · Architecture: [ADR 0002](../adr/0002-architecture-slice-1.md), amendment of 2026-12-22

## Usable result
A coding agent asks Rulark which approved changes nobody is building, takes one, and the PO sees who took it. The PO and agents record doubts, answers and reasons on the Rules themselves, and set Rules aside without losing them.

## Scope
The approved Rules are the contract; read them in Rulark. This table says which ticket builds each one.

| Ticket | Rules |
| --- | --- |
| [01](../../.scratch/slice-2/issues/01-reasons-and-logins.md): reasons and logins on withdrawals and changes | [001](https://rulark.frega.workers.dev/rules/RULARK-001), [002](https://rulark.frega.workers.dev/rules/RULARK-002), [012](https://rulark.frega.workers.dev/rules/RULARK-012) |
| [02](../../.scratch/slice-2/issues/02-questions-and-answers.md): questions and answers | [013](https://rulark.frega.workers.dev/rules/RULARK-013), [014](https://rulark.frega.workers.dev/rules/RULARK-014), [015](https://rulark.frega.workers.dev/rules/RULARK-015) |
| [03](../../.scratch/slice-2/issues/03-icebox-and-archive.md): icebox and archive | [016](https://rulark.frega.workers.dev/rules/RULARK-016), [017](https://rulark.frega.workers.dev/rules/RULARK-017), [018](https://rulark.frega.workers.dev/rules/RULARK-018), [019](https://rulark.frega.workers.dev/rules/RULARK-019) |
| [04](../../.scratch/slice-2/issues/04-take-deltas.md): list, take and release Deltas | [005](https://rulark.frega.workers.dev/rules/RULARK-005), [006](https://rulark.frega.workers.dev/rules/RULARK-006), [007](https://rulark.frega.workers.dev/rules/RULARK-007), [008](https://rulark.frega.workers.dev/rules/RULARK-008), [009](https://rulark.frega.workers.dev/rules/RULARK-009), [010](https://rulark.frega.workers.dev/rules/RULARK-010), [011](https://rulark.frega.workers.dev/rules/RULARK-011) |
| [05](../../.scratch/slice-2/issues/05-web-redesign.md): a web app that shows the whole list and one Rule in full | none changes; the web side of the Rules above |

Slice 1 already delivers [RULARK-003](https://rulark.frega.workers.dev/rules/RULARK-003) and [RULARK-004](https://rulark.frega.workers.dev/rules/RULARK-004).

Every action on a Rule works in the web app, beside the list of all Rules, and through MCP. Two exceptions: approving is web only, one Rule at a time, and Deltas are listed, taken and released only through MCP.

## Out of this slice
Any tracker, and with it the status Ticketed; GitHub/CI and Merged, Deployed, Tested (slice 3); duplicating an old version; archiving an approved Rule, which [RULARK-016](https://rulark.frega.workers.dev/rules/RULARK-016) v2 and [RULARK-078](https://rulark.frega.workers.dev/rules/RULARK-078) add later; creating or editing Rules in the web app.

## Assumptions
The approved Rules do not cover these cases. Each is easy to change.

- Releasing a Delta is refused while someone holds a later Delta of the same Rule, and the error names the later one. Otherwise the released part could not go back to the list as one Delta up to the latest approved version (RULARK-005).
- A question cannot be answered while its Rule is in the icebox or archived, as it cannot be asked there (RULARK-018).
- Changing a questioned pending version without altering its text is refused; answering the question is how the wording stays.

## Exposure
No flag. Merging to `main` updates Rulark's own Rulark. Its migration only adds columns and tables. Rules approved before this slice were never taken, so all of them appear among the Deltas nobody took, including those slice 1 already built.
