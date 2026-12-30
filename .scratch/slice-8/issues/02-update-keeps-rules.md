# 02: Updating keeps every Rule

## Action and scope
A test updates a database that holds Rules, versions, approvals and questions from the last released version and reads them all back.

## Expected output and done criteria
- [ ] The examples of RULARK-198 hold.
- [ ] The test runs in CI for each version after 0.1.0, starting from data of the version before it.

## Validation
The test itself, in CI.

## References
[Slice 8](../../../docs/slices/slice-8.md)

## Prerequisites
The database move to Cloudflare, with its path for people who host Rulark elsewhere, and RULARK-198 approved.

## Readiness
Needs info. From the plan of the database move: what a self-hosted Rulark runs on.
