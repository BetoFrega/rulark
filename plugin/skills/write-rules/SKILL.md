---
name: write-rules
description: Use when creating, changing, or withdrawing Rules in Rulark through its MCP tools (create_rule, change_rule, withdraw_pending_change), or when a person asks to store a product rule in Rulark.
---

# Write Rules in Rulark

A Rule is one sentence about how the product behaves, that a person can check as "the product does this or not". Its examples are Given / When / Then scenarios, and its reason says why the Rule exists. Only a person approves a Rule, on its page in the Rulark web app; no MCP tool approves.

## Link every Rule you mention

Every time you name a Rule to a person, link its id to the `url` that the Rulark tools return for it: [RULE-005](https://rulark.example/rules/RULE-005). The person reviews the diff and approves on that page, so a bare id makes them search for it. If you lack the `url`, call `get_rule` first.

## Creating

- Call `list_rules` for the Area first. `create_rule` refuses a sentence that another Rule in the Area already has, but not a reworded duplicate or a Rule that contradicts this one. Bring a near duplicate or a conflict to the person.
- Write one behavior per Rule. A sentence joined by "and" or "or" that a person could approve one half of is two Rules.
- In a Rule's examples, name other Rules by role, such as "a new Rule" or "Rule A", not by id: an id like RULE-001 reads as a reference to that real Rule.
- Pass an `idempotencyKey` so a retry after a timeout returns the Rule already created instead of creating a second one.

## Changing

- Read the Rule with `get_rule` first. On an approved Rule, `change_rule` creates a pending version and the approved one stays in effect. If a pending version exists, `change_rule` replaces it: unless the person asked for exactly that change, show them the pending version you would replace and get their go-ahead.
- `examples` replaces the whole list: send every example to keep. `reason: null` removes the reason.
- When the person no longer wants a pending change on an approved Rule, call `withdraw_pending_change`. A Rule never approved cannot be withdrawn; change it instead.

## Reporting

Compare the text in each tool result, which is what Rulark stored, with what you meant: an escaped quote (`\"`) in a parameter can be stored with its backslash. A Rule is in effect only when `get_rule` shows the version under `approved`. After writing, tell the person which Rules wait for their approval, each one linked.
