# 01: A person or an agent connects a repository to a product

## Action and scope
The products page and the MCP tools connect a GitHub repository to a product by its owner and name, replace it, and disconnect it. Connections live in the database, in a table of their own, and the `CONNECTED_REPOSITORY_IDS` variable goes away. The sender names its product, and Rulark accepts the evidence only when that product's repository is the one in the GitHub Actions token. Marks count only the evidence of the product's repository.

## Expected output and done criteria
- [ ] The examples of RULARK-027 v3, RULARK-085 and RULARK-086 hold.
- [ ] The product shows its repository and who connected it, on the page and in `list_products`.
- [ ] Connecting a repository that another product has is refused with the name of that product, also when two people connect it at the same time.
- [ ] After the first accepted evidence, a renamed repository stays connected, and another repository that takes the old name is refused.
- [ ] The migration connects each repository that already sent evidence to the product whose Rules it names.
- [ ] The CI log warns about an Implements line that names a Rule of another product.
- [ ] This repository's workflows name the product RULARK, the README explains how to connect a repository, and ADR 0004 records that both sides name each other.
- [ ] The page passes axe, works with the keyboard and shows a refusal next to the field it is about.

## Validation
Core, web and MCP tests on Node and inside the Workers runtime; the migration on a database with evidence of Rulark; axe on the page. After the deploy, compare the marks of every Rule of Rulark with the ones from before it.

## References
[Slice 6](../../../docs/slices/slice-6.md), [ADR 0004](../../../docs/adr/0004-status-evidence-from-ci.md). Rules [027](https://rulark.frega.workers.dev/rules/RULARK-027), [085](https://rulark.frega.workers.dev/rules/RULARK-085), [086](https://rulark.frega.workers.dev/rules/RULARK-086).

## Prerequisites
RULARK-085, RULARK-086 and version 3 of RULARK-027 approved.

## Readiness
Needs info. Beto Frega approves the three versions above.
