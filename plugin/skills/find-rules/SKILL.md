---
name: find-rules
description: Use when a person wants the rules their code already follows written as Rules in Rulark, as when a product starts with an empty list, or asks what rules a repository, folder or feature has.
---

# Find the rules in the code

The product already follows rules that nobody wrote down. Store the ones worth a person's approval as pending Rules, and they decide each one on its page in the Rulark web app. A person reads every Rule you store, so ten they care about beat a hundred that are only true.

When the person only asked what the rules are, answer, offer to store them, and end with the last item of [Report](#report).

## Know what is already there

Find the product with `list_products`, and ask when you cannot tell which one the repository is. Read its Rules with `list_rules` three times: active, and with `place` set to `icebox` and to `archived`. A Rule already there is not found again, and one set aside was already refused. Before you propose anything about a part, read its Rules with `get_rule`: their examples and reasons often settle what the sentence leaves out.

Tell the person first where the code does something other than an approved Rule says, and store no Rule for what the code does there. When the Rule is active, also record it as an open question on its approved version with `question_version`, saying where, unless a question on the Rule, answered or not, already says so.

Record no question when the code has not started on the approved version, as when it still does what the version before says (the Rule's page has it): that is work still to build, not a disagreement. Say so when you cannot tell which it is.

## Take one part at a time

Unless the person named a part, look at what people can do with the product (screens, endpoints, commands, emails, jobs) and name its parts in the words of its users, using the Areas the product already has. Start with the part where a silent change would cost the most, usually money, access, limits or deadlines. Do not wait for a go-ahead: read it and store its rules, then report the parts, which one you did and which you suggest next.

## What counts as a rule

A rule is behavior that somebody who uses or sells the product would notice if it changed, and could reasonably want otherwise: who may do what, what something costs, how many, how long, what happens next, what is refused.

Leave out how the code works inside (retries, caching, indexes, batch sizes, types), what any product of this kind does (a required field, a password being hashed), and what a library does by default. When unsure, imagine the product owner reading the sentence: would they ever say "no, change that"?

Tests, user-facing messages and documentation show which behavior somebody meant. Read them along with the code, and follow each candidate to where it takes effect: code nobody calls, a flag that is off or a value that configuration overrides is not how the product behaves. Say when configuration that is not in the repository could change what you found.

## Doubts

Code shows what happens, never that somebody wants it. Store a doubtful rule like any other and record the doubt on it with `question_version`, saying what you saw and where, when:

- the code, its tests, its messages or its documentation disagree with each other;
- a comment or commit calls it temporary, a workaround or a TODO, or dates it to an event that has passed;
- it names one particular customer, person, id or date;
- it looks like a mistake, such as a limit that one way in checks and another does not, or a blocked state with no way out;
- terms, help or marketing pages promise it and no code does it.

The sentence says what the code does, or what is promised when no code does it, and the question asks whether that is what they want.

## Reasons

Give a reason only when the repository states one, in a comment, a commit message, a decision record or a document, or the person does. Otherwise write no reason: a plausible one that you wrote would be approved as the product's own. The impact that write-rules asks for is not a reason of yours, so a high-impact Rule still says `Impact: high.`, which is then all its reason field holds, and a low-impact Rule without a stated reason has an empty one.

## Store them

Store every rule of the part with the [write-rules](../write-rules/SKILL.md) skill, the costliest to get wrong first, in an Area named for the part of the product. Each sentence holds one behavior, so the person can accept or refuse it whole, in the language of the product's Rules, or of the person when it has none. Do not stop to ask before storing: where write-rules would ask the person about a found rule, store it and record that question on it. When a create is refused for the space's limit, stop.

## Report

Tell the person, in one message:

- each Rule you stored, linked, with the file and line it comes from, since Rulark's Rules have no field for code;
- which of them carry a question, so they read those first;
- what you did not store because of the space's limit;
- the parts of the product, and the one you suggest next;
- last, each archived or icebox Rule that the code you read still follows, linked, unless an active Rule says the same: the code does something that was set aside.

## After they approve

The product already does what these Rules say, but Rulark does not know it: an approved Rule shows as a Delta to build. Offer to close that gap as [build-from-rules](../build-from-rules/SKILL.md) says: take each Delta, name its version in the tests that check it, and record a pull request that lists the versions on an `Implements` line. Rulark shows them as Merged and Tested when the repository is connected and its CI reports the status. A Rule that promises what no code does is still to build.
