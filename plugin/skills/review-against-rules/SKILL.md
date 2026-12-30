---
name: review-against-rules
description: Use when reviewing a pull request, a branch or a diff of a product whose Rules live in Rulark, to check that the change does what the approved Rules say.
---

# Review a change against Rulark's Rules

Compare what the change does with what a person approved. This is one part of a review, beside whatever else the repository asks of a reviewer.

A review changes nothing in Rulark except a question. Run code or tests to settle what reading cannot, in a throwaway copy when you edit them. Do not approve or change a Rule, take or release a Delta, or record a pull request: those belong to people and to whoever builds. When the code and a Rule disagree, report it; never fit the Rule to the code.

## 1. Collect the Rules

1. Read the whole diff and write down each behavior it adds, changes or removes, as something a user or a caller would see. A refactor has none; say so and check that it kept behavior.
2. Find the product with `list_products`: its `repository` is the one under review, and its prefix starts the ids of its Rules. Several products can share a repository; search each that the change can touch.
3. Read the description's Implements lines (`Implements SHOP-005 v1, SHOP-006 v2`; code blocks and HTML comments do not count). Call `get_rule` for each.
4. A description names what the author meant to build, not everything they touched. Call `list_areas`, then `list_rules` for each Area the change touches, or with `text` for the words of each behavior, and `get_rule` for each Rule that could apply. `list_rules` can be too large without `area` or `text`; `text` matches one literal string, so pass one short word per call. It shows sentences only: read the examples with `get_rule` before you set a Rule aside as unrelated.

When the Rulark tools are missing or refuse sign-in, say so and report the change as not checked against its Rules. Do not judge from ids, test names or memory.

## 2. Choose the version

Judge against `approved`, the newest version a person approved, including its examples. A `pending` version waits for a decision: it neither allows nor forbids anything. Never call a difference from it a defect.

Rulark shows today's state. For an already merged change, compare each version's approval date with the merge date, and ignore marks the change itself produced.

## 3. Compare

For each Rule, find the code that does it, and check each example, not only the sentence, including its test. Report:

- **Disagrees**: the code does other than the approved version says, whether or not the Rule is named. Give what the Rule says, what the code does, and where.
- **Not approved**: an Implements line names a version that has no approval, or an unknown Rule or version.
- **Outdated**: an Implements line names a version older than `approved`.
- **Incomplete**: a named version is only partly built. Implements lists only what this pull request finishes.
- **Unnamed**: the change finishes a version that no Implements line names, so Rulark will not show it as Merged.
- **Untested**: no test name carries the Rule and version, as in `refunds take 5 days (SHOP-005 v1)`, or the named test would still pass with the behavior broken.
- **No Rule**: a behavior from step 1 that no approved Rule covers. Say the behavior in one sentence a person could approve. A pending Rule that describes it does not cover it: link it as waiting. Do not store a new Rule unless the person asks; if they do, follow [write-rules](../write-rules/SKILL.md).
- **Doubt**: the wording can be read two ways and the code took one, or the Rule has an open question (`answer: null`) or `markedForRefinement` on what the change builds. Show it; do not pick the reading for the person. To leave it on the Rule, `question_version` with `request: unasked`.

The repository's instructions say which of these block a merge. When they do not say, report each finding and let the person decide.

## 4. Report

Lead with whether the change matches its approved Rules. Then one entry per finding, with the Rule linked to its `url`, its version, and the file and line. List the Rules you checked and found matching, linked, and anything you could not check. "No findings" means you read the diff and every Rule that applies.

Post on the pull request only when the person or the repository's process asks for it.
