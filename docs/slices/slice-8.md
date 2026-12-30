# Slice 8: each person manages their own data

A person exercises their rights over their data in the web app, with no step by the operator.

| Rule | Behavior | State |
|---|---|---|
| [RULARK-219](https://rulark.frega.dev/rules/RULARK-219) | Download my personal data | built, `/account` |
| [RULARK-220](https://rulark.frega.dev/rules/RULARK-220) | Administrator downloads the whole space | built, `/settings/space` |
| [RULARK-221](https://rulark.frega.dev/rules/RULARK-221) | See and disconnect agents | built in slice 5, `/agents` ([PR 103](https://github.com/BetoFrega/rulark/pull/103)) |
| [RULARK-218](https://rulark.frega.dev/rules/RULARK-218) | Delete my account | not built; two decisions open |
| [RULARK-222](https://rulark.frega.dev/rules/RULARK-222) | Expired records erase themselves | not built |
| [CLOUD-039](https://rulark.frega.dev/rules/CLOUD-039), [CLOUD-042](https://rulark.frega.dev/rules/CLOUD-042) | Leave the waitlist; unconfirmed entries erase themselves | after the waitlist merges |

Both downloads are JSON; `format` names the version of the shape (`rulark.personal-data/1`, `rulark.space/1`). Actions on Rules are recorded under the GitHub login of the time, so the personal file lists those under the current one. Importing a file is not part of this slice.
