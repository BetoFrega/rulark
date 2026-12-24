# 02: A person or an agent registers a product and works in it

## Action and scope
A page in the web app and an MCP tool register a product with its name and prefix. An MCP tool lists the products. Creating a Rule and listing Rules, Areas or Deltas take the product's prefix; tools that take a Rule id do not change.

## Expected output and done criteria
- [ ] The examples of RULE-079, RULE-080, RULE-081 and RULE-084 hold, except keeping the prefix of a deleted product, since no product can be deleted yet.
- [ ] Two people who register the same prefix at the same time get one product and one refusal.
- [ ] Retrying `create_rule` with the same idempotency key still returns the Rule already created.
- [ ] Two Rules created in the same product at the same time get different numbers.
- [ ] The plugin's skills tell an agent to find its product before it lists or writes, and to ask the person when it cannot tell; the plugin has a new version. This repository's `AGENTS.md` names the product RULARK.
- [ ] The page passes axe, works with the keyboard and shows a refusal next to the field it is about.

## Validation
Core, web and MCP tests on Node and inside the Workers runtime; axe on the page. After the deploy, register Tudo Macaé with the prefix Beto Frega chooses.

## References
[Slice 4](../../../docs/slices/slice-4.md). Rules [079](https://rulark.frega.workers.dev/rules/RULE-079), [080](https://rulark.frega.workers.dev/rules/RULE-080), [081](https://rulark.frega.workers.dev/rules/RULE-081), [084](https://rulark.frega.workers.dev/rules/RULE-084).

## Prerequisites
01. RULE-079, RULE-080, RULE-081 and RULE-084 approved.

## Readiness
Blocked by 01.
