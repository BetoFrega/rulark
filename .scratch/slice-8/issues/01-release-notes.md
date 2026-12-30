# 01: CI publishes a version with its notes

## Action and scope
`CHANGELOG.md` holds the notes of each version. CI publishes the version of `package.json` as a tag and a GitHub release when it has no tag yet; `0.0.0` publishes nothing.

## Expected output and done criteria
- [x] The notes of a version are refused without what changed and what to do to update (RULARK-199).
- [x] With version `0.0.0`, the release job publishes nothing.

## Validation
`test/release-notes.node-test.ts`. The publication itself runs for the first time in ticket 03.

## References
[Slice 8](../../../docs/slices/slice-8.md)

## Prerequisites
RULARK-199 approved.

## Readiness
Needs info. From Beto: the approval of RULARK-199.
