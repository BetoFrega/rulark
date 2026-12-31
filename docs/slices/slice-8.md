# Slice 8: each person manages their own data

A person exercises their rights over their data in the web app, with no step by the operator.

| Rule | Behavior | State |
|---|---|---|
| [RULARK-219](https://rulark.frega.dev/rules/RULARK-219) | Download my personal data | built, `/account` |
| [RULARK-220](https://rulark.frega.dev/rules/RULARK-220) | Administrator downloads the whole space | built, `/settings/space` |
| [RULARK-221](https://rulark.frega.dev/rules/RULARK-221) | See and disconnect agents | built in slice 5, `/agents` ([PR 103](https://github.com/BetoFrega/rulark/pull/103)) |
| [RULARK-218](https://rulark.frega.dev/rules/RULARK-218) | Delete my account | built, `/account/delete` |
| [RULARK-222](https://rulark.frega.dev/rules/RULARK-222) | Expired records erase themselves | built, the daily run of the cron trigger |
| [CLOUD-039](https://rulark.frega.dev/rules/CLOUD-039), [CLOUD-042](https://rulark.frega.dev/rules/CLOUD-042) | Leave the waitlist; unconfirmed entries erase themselves | built |

On Rulark Cloud, the personal file and the deletion also cover the confirmed email address and the waitlist entry (`src/cloud/account.ts`). Both downloads are JSON; `format` names the version of the shape (`rulark.personal-data/1`, `rulark.space/1`). Actions on Rules are recorded under the GitHub login of the time, so the personal file lists those under the current one. Importing a file is not part of this slice.

Deleting an account is confirmed by a link sent to the person's email, good once for an hour. A Rulark that cannot send email does not delete accounts. Spaces where the person is the only member are erased with `rulark_erase_space`, which space deletion also uses. Until a space can be deleted in the web app, the page that refuses the only administrator asks them to give the role to someone else.
