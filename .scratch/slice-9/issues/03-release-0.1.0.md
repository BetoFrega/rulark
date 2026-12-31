# 03: Release 0.1.0 with an action to pin

## Action and scope
Set the version to `0.1.0`, rename `## Unreleased` to it, show `BetoFrega/rulark/send-status@v0.1.0` in the README, and change the home page of Rulark Cloud, which says that no version has been released (CLOUD-013).

## Expected output and done criteria
- [ ] The release `v0.1.0` exists with its notes.
- [ ] A test keeps what the 0.1.0 action sends accepted by the server (RULARK-200).
- [ ] The home page no longer says that no version has been released.

## Validation
The release page on GitHub; CI.

## References
[Slice 9](../../../docs/slices/slice-9.md)

## Prerequisites
Tickets 01 and 02, a new version of CLOUD-013 approved, and Beto's word to publish: keep the pull request a draft until then, because merging it publishes the release.

## Readiness
Blocked by 01, 02.
