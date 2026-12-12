---
name: build-from-rules
description: Use before writing or changing code, tests, or tickets for a product whose Rules live in Rulark, to build against the approved Rules of the Area you touch.
---

# Build from Rulark's approved Rules

Rulark holds how the product behaves. Build against the version a person approved.

1. Find the Rules for the behavior you change: `list_areas`, then `list_rules` for the Area, then `get_rule` for each Rule that applies.
2. Build against `approved` only. A `pending` version waits for a person's decision and may change or be withdrawn; the `note` field says which version is in effect. A Rule with `approved: null` is not decided yet: do not build it unless the person asks.
3. When the code, a ticket, or the person's request disagrees with an approved Rule, tell the person, with the Rule's link (its `url`), before you build either side. Do not change the Rule to match the code.
4. Name the Rules you implement, linked, in the PR description and in your report to the person.
