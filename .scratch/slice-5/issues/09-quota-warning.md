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

## Findings on the source (2026-12-26)
The source is not chosen yet.

- **Real read on the free plan:** `GET /projects/{project_id}` returned `compute_time_seconds: 108052` (30.0 CU-hours) for the period that started 2026-12-12T13:20:40Z. At that rate a 31-day month uses about 66 CU-hours. Neon documents this field for the free plan and calls it approximate ([usage on the Free plan](https://neon.com/docs/introduction/usage-calculations#tracking-usage-on-the-free-plan)). Updates can take up to an hour.
- **Consumption history API:** needs a paid plan (same page).
- **Neon's own notices:** unconfirmed for the free plan. A [third-party report](https://github.com/baby-feelings/cyberattack_info_api/issues/687) shows an email at 80 of 100 CU-hours. The official pages do not mention one, and [spending notifications](https://neon.com/docs/introduction/plans#spending-notifications) are for paid plans only.
- **API keys:** Neon offers no read-only key. The narrowest one, project-scoped, [can read and change the whole project](https://neon.com/docs/manage/api-keys#create-project-scoped-organization-api-keys).
