# Slice 4: One Rulark holds the Rules of several products

Status: accepted (2026-12-24) · Decided by: Beto Frega, who approved RULE-079 to RULE-084

## Usable result
The PO registers Tudo Macaé next to Rulark and writes its Rules, without a change to the server. Each id says which product the Rule belongs to, the Rule list shows what waits for approval in both, and an agent working on one product never lists the Rules or Deltas of the other.

## Scope
The Rules are the contract; read them in Rulark. This table says which ticket builds each one.

| Ticket | Rules |
| --- | --- |
| [01](../../.scratch/slice-4/issues/01-ids-with-prefix.md): the existing Rules belong to the product Rulark, with ids such as RULARK-005 | [082](https://rulark.frega.workers.dev/rules/RULE-082) |
| [02](../../.scratch/slice-4/issues/02-register-products.md): a person or an agent registers a product and works in it | [079](https://rulark.frega.workers.dev/rules/RULE-079), [080](https://rulark.frega.workers.dev/rules/RULE-080), [081](https://rulark.frega.workers.dev/rules/RULE-081), [084](https://rulark.frega.workers.dev/rules/RULE-084) |
| [03](../../.scratch/slice-4/issues/03-filter-by-product.md): the Rule list can be filtered to one product | [083](https://rulark.frega.workers.dev/rules/RULE-083) |

01 comes first, then 02, then 03.

## The old ids
Every existing Rule keeps its number: RULE-005 becomes RULARK-005. The RULE ids stop working, with no redirect (Beto Frega, 2026-12-23). Ticket 01 rewrites the ids in the tests and documents, and in the Implements lines of the merged pull requests.

## Out of this slice
- Connecting a repository to a product, in the web app and over MCP. It is the next delivery, and until then only Rulark's repository sends evidence. The connected repository stays in the Worker's configuration. Anyone could name a repository that is not theirs, so the repository also has to say which product it sends evidence to.
- Several repositories for one product.
- Spaces, roles and access per product. Everyone on the allowlist reaches every product.
- Moving a Rule to another product; deleting a product; creating Rules in the web app.

## Assumptions
The Rules do not cover these cases. Each is easy to change.

- A prefix has 2 to 10 letters from A to Z, and is stored in capitals.
- The name of a product can change at any time, and two products can have the same name.
- Two products can each have an Area with the same name. A repeated sentence is refused only inside the same Area of the same product.
- Numbers above 999 take a fourth digit.
- A prefix corrected before the first Rule stays reserved for its product. RULE is reserved for Rulark, whose ids started with it, so an old link never opens the Rule of another product.
- The three tickets go in one pull request: without 02, a new Rulark could not create its first Rule.

## Exposure
No flag. Merging to `main` updates Rulark's own Rulark. The deploy migrates the database before it publishes the Worker, so the previous Worker runs on the new schema until the new one is live, and longer if publishing fails. The migration has to keep that Worker working. Between the deploy and the first evidence sent after it, marks can be missing. The migration of the ids is undone only by another migration, so ticket 01 rehearses it first.
