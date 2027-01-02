---
name: refine-rules
description: Use when a person wants to refine, review, or grill Rules in Rulark before approving them, going Rule by Rule in a refinement session.
---

# Refine Rules in Rulark

Goal: each Rule in the session reaches a wording the person will approve as written. Write each decision through the [write-rules](../write-rules/SKILL.md) skill, which also says how to link every Rule and Area you mention.

## Prepare

When the person names no Rules, the scope is the ones marked for refinement: `list_rules` with `markedForRefinement: true`. When the session settles on keeping a marked wording, remove the mark with `set_refinement`: a marked Rule cannot be approved.

Read the Rules in scope with `list_rules`, passing the prefix of the product (`list_products` shows it), and `get_rule`, and the code and records they touch. List the gaps: a sentence a person could read two ways, two behaviors in one Rule, an edge case no Rule covers, Rules that contradict each other, a reason that only restates the sentence, and what can be removed ([write-rules](../write-rules/SKILL.md), "Keep it short"). Show the person the list of topics and how many questions it takes, and take their own points first.

## Ask

Ask one question per message, about one Rule, with its link. Open with where the session stands: how many Rules and questions remain. Ask a pending question once; if the person asks for it again, restate it in full in one message.

Fit the format to the question:

- **Wording:** quote the current sentence and the proposed sentence verbatim, and ask yes or no.
- **Tradeoff:** give the gap, a concrete scenario that shows where the options differ (name Rules in it by role, such as "Rule A", not by real ids), each viable option with its real consequence, and your recommendation with the reason. Keep this longer format for real tradeoffs; on a small wording question it buries the choice.

A sentence you propose, with the reason and examples that change with it, has passed "Review before writing" in `write-rules` first, so the person says yes only once.

A recommendation rests on product consequences. When an option only spares implementation work, say so plainly; the person will ask why, and "it was easier to build" is not a product reason.

## Keep terms exact

Each verb and state names one thing across all Rules. When the person draws a distinction between two terms, such as two ways to set a Rule aside, write their definition back and get a yes before recording it. When lifecycle states or verbs multiply, offer a state diagram early: it settles in one picture what several questions leave confused.

## Record

As soon as the person decides, update the pending Rule with `change_rule`, or create the new Rule. The Rule is the record of the decision: update its reason when the decision changes why the Rule exists. Confirm in one line with the link, then ask the next question.

When the person leaves a doubt open, record it with `question_version`; when they settle one without a new wording, use `answer_question`. A draft they do not want now goes to the icebox (`put_in_icebox`), and one they do not want at all to the archive (`archive_rule`).

## Finish

The session ends when every topic is decided or set aside by the person. List the Rules ready for approval, each linked, and the topics set aside.

## Say why you act

Each write takes `request`: follow "Say why you act" in the `write-rules` skill.
