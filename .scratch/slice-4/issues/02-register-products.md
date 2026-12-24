# 02: A person or an agent registers a product and works in it

## Action and scope
A page in the web app and an MCP tool register a product with its name and prefix, and change the name at any time and the prefix before its first Rule. The page lists the products. An MCP tool lists the products. Creating a Rule and listing Rules, Areas or Deltas take the product's prefix; tools that take a Rule id do not change.

## Expected output and done criteria
- [x] The examples of RULARK-079, RULARK-080, RULARK-081 and RULARK-084 hold.
- [x] The name and the prefix can be changed on the page and over MCP.
- [x] Registering or changing to RULE, a prefix another product has or had, or one that is not 2 to 10 letters is refused.
- [x] Two people who register the same prefix at the same time get one product and one refusal.
- [x] Retrying `create_rule` with the same idempotency key still returns the Rule already created.
- [x] Two Rules created in the same product at the same time get different numbers.
- [x] The plugin's skills tell an agent to find its product before it lists or writes, and to ask the person when it cannot tell; the plugin has a new version. This repository's `AGENTS.md` names the product RULARK.
- [x] The page passes axe, works with the keyboard and shows a refusal next to the field it is about.

## Validation
Core, web and MCP tests on Node and inside the Workers runtime; axe on the page. After the deploy, register Tudo Macaé with the prefix Beto Frega chooses.

## References
[Slice 4](../../../docs/slices/slice-4.md). Rules [079](https://rulark.frega.workers.dev/rules/RULARK-079), [080](https://rulark.frega.workers.dev/rules/RULARK-080), [081](https://rulark.frega.workers.dev/rules/RULARK-081), [084](https://rulark.frega.workers.dev/rules/RULARK-084).

## Prerequisites
01. RULARK-079, RULARK-080, RULARK-081 and RULARK-084 approved.

## Delivery
In one pull request with 01 and 03.

## Readiness
Blocked by 01.
