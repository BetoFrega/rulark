---
name: write-rules
description: Use when creating, changing, withdrawing, questioning, archiving or putting Rules in the icebox in Rulark through its MCP tools, or when a person asks to store a product rule in Rulark.
---

# Write Rules in Rulark

A Rule is one sentence about how the product behaves, that a person can check as "the product does this or not". Its examples are Given / When / Then scenarios, and its reason says why the Rule exists. Only a person approves a Rule, on its page in the Rulark web app; no MCP tool approves.

## Link every Rule and Area you mention

Every time you name a Rule to a person, link its id to the `url` that the Rulark tools return for it: [SHOP-005](https://rulark.example/rules/SHOP-005). The person reviews the diff and approves on that page, so a bare id makes them search for it. If you lack the `url`, call `get_rule` first.

Link an Area you name to the person too, to the `url` that `list_areas` returns for it.

## Choosing the product

One Rulark can hold several products. The id of a Rule starts with the prefix of its product, as SHOP in SHOP-001. Pass that prefix as `product` when you create a Rule or list Rules, Areas or Deltas; `list_products` shows the products. When you cannot tell which product the person means, ask. A tool that takes a Rule id needs no product.

Register a product with `register_product` only when the person asked, with the name and prefix they chose. The prefix cannot change once the product has a Rule; `change_product` corrects it before that.

## Say why you act

Every tool that changes something about a Rule takes `request`, and refuses a call without it. The Rule's page shows it to people as what you said, so answer for that one call:

- `asked`: a message of the person asked for this very action, as when they say "raise SHOP-005 to High" and you set that priority.
- `step`: you chose the action to do something the person asked for, as when they say "build the checkout" and you take the Delta of a checkout Rule.
- `unasked`: nothing the person asked for needed it, as when you record a doubt or write a Rule they did not ask about.

When in doubt between two, take the one that claims less of the person: `step` over `asked`, `unasked` over `step`.

## When a role is missing

You can do only what the person signed in can do in that space. Writes creates and changes Rules, Approves approves them, sets their priority and sets them aside, Builds takes Deltas, and Administers registers products and connects repositories. Anyone in the space reads and questions. When a tool answers that a role is missing, nothing was changed: tell the person which role it needs, and that someone who administers the space gives it in Settings in the web app. Offer to record the doubt with `question_version` when the person wanted another wording. Do not try the same change another way.

## Review before writing

A person reads each version you write as the truth about their product, and the author of a sentence reads into it what they meant. So before `create_rule` or `change_rule`, have the drafts reviewed by an agent that did not write them.

Start one agent for all the drafts you have at once. Brief it with the path of [review.md](review.md), the drafts, the product prefix and the person's messages word for word. Leave your own argument for the drafts out: a reviewer who hears it tends to agree. Without a tool that starts an agent, follow review.md yourself in a separate pass after drafting.

Then act on each verdict:

- `fix`: apply it and write, without troubling the person. A fix that changes what the product does is an `ask`.
- `ask`: ask the person, and do not write that Rule before they answer, even when you disagree with the finding. The exceptions are written as pending without waiting: the rules found for a person who asked for those their code already follows; a Rule you derive from an approved one while building, when the review agrees that it follows from that Rule, is low impact and contradicts no Rule; and a choice met while building that the person could not answer or nobody was there to answer. Record the open choice on each with `question_version`, except on the derived one.

Impact is high when the behavior touches money, personal data or permissions, or does something that cannot be undone. Otherwise it is low. Say which in the reason of every Rule you store, and raise it when a change to a Rule makes it high. For a derived Rule, pass the approved Rule it follows from as `derivedFrom` to `create_rule`, and name it to the reviewer.

When the person dictated the words, apply no fix: show them the findings and write after they choose.

A wording the person approved after it passed this review is written without another one.

## Creating

- Call `list_rules` for the product first: what a draft would repeat or contradict may sit in another Area. `create_rule` refuses a sentence that another Rule in the Area already has, but not a reworded duplicate or a Rule that contradicts this one. Bring a near duplicate or a conflict to the person.
- Write one behavior per Rule. A sentence joined by "and" or "or" that a person could approve one half of is two Rules.
- When a Rule depends on what another Rule of the same product says, such as a list of options, a definition or a condition, write that Rule's id in the sentence and say only what this Rule adds. Do not copy what it says into the sentence or the reason, not even as a reminder: the copy stays behind when the other Rule changes. The sentence still says who does what without opening the cited Rule.
- A list of options, definition or condition that several of your drafts share, and that no Rule of the product says yet, gets a Rule of its own. Create it first, then cite its id in the others.
- In a Rule's examples, name the made-up Rules of a scenario by role, such as "a new Rule" or "Rule A", not by id: an id like SHOP-001 reads as a reference to that real Rule.
- Pass an `idempotencyKey` so a retry after a timeout returns the Rule already created instead of creating a second one.

## Changing

- Read the Rule with `get_rule` first. On an approved Rule, `change_rule` creates a pending version and the approved one stays in effect. Send `changeReason`, why the behavior changes now; it is required on an approved Rule, and whoever approves and builds the change reads it. It is not the Rule's own `reason`, which says why the Rule exists. If a pending version exists, `change_rule` replaces it, and keeps it in the history only when someone questioned it or once approved it: unless the person asked for exactly that change, show them the pending version you would replace and get their go-ahead.
- `examples` replaces the whole list: send every example to keep. `reason: null` removes the reason.
- When the person no longer wants a pending change on an approved Rule, call `withdraw_pending_change` with the reason. A Rule never approved cannot be withdrawn: change it, or set it aside.

## Prioritizing

`set_priority` says how soon a Rule should be built: `high`, `normal` (where every Rule starts) or `low`. It is the person's decision, so set it only when they ask. It needs no approval, and it stays on the Rule after it is built, so the next change to that Rule starts with the same priority.

## Marking for refinement

`set_refinement` marks a Rule that needs another look when nobody has a question to write yet, or removes the mark. Anyone who sees the product can. A person cannot approve a marked Rule until the mark is removed. Rulark removes the mark when the Rule's sentence, examples or reason change, or the Rule is archived or put in the icebox.

## Questioning

`question_version` records a doubt about the pending or approved version without changing its status. Answer an open question with `answer_question` when the wording stays, and with `change_rule` when the answer is a new wording. An answer is the person's decision: ask them before you write it.

## Setting aside

Setting a Rule aside always takes a reason. `put_in_icebox` is for "it may be worth it, but it is not a priority now", and only for a Rule never approved. `archive_rule` is for a Rule nobody wants, and `archive_rules` archives several at once with one reason, or none of them. An approved Rule can be archived only while none of its versions is Merged and nobody holds its Delta. Archiving it undoes a person's approval, so do it only when the person asked. `take_out_of_icebox` and `unarchive_rule` bring a Rule back as it was, with the same versions and questions and no mark for refinement. `list_rules` leaves these Rules out unless you pass `place`. Until it is back, a Rule can only be read or moved.

## Reporting

Compare the text in each tool result, which is what Rulark stored, with what you meant: an escaped quote (`\"`) in a parameter can be stored with its backslash. A Rule is in effect only when `get_rule` shows the version under `approved`. After writing, tell the person which Rules wait for their approval, each one linked. When Rulark itself made the work harder than it should be, offer a request through [request-feature](../request-feature/SKILL.md).
