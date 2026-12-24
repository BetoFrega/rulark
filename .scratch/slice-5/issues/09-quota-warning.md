# 09: The operator hears before the database quota ends

## Action and scope
On Neon Free, the database stops for everyone when the project uses its 100 CU-hours of the month ([plans](https://neon.com/docs/introduction/plans)). Warn the operator by email at 70. First find out how to read the usage on the free plan: Neon's own notices, its API ([consumption limits](https://neon.com/docs/guides/consumption-limits)), or another source. Prefer one that keeps no Neon key in the Worker.

## Expected output and done criteria
- [ ] The ticket records which source was chosen, with evidence that it works on the free plan.
- [ ] The operator receives one warning per month when usage passes 70 CU-hours, checked with a lower threshold.
- [ ] A failure to read the usage is reported, not silent.
- [ ] The README says what to do when the warning arrives.

## Validation
One real warning received with a lower threshold.

## References
[Slice 5](../../../docs/slices/slice-5.md), [ADR 0005](../../../docs/adr/0005-spaces-in-separate-schemas.md).

## Prerequisites
None to investigate. Sending the email may need 04.

## Readiness
Ready.
