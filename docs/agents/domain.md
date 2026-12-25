# Domain documentation

- **Vocabulary:** the canonical product vocabulary (Rule, Area, Delta, the marks Merged, Deployed and Tested, which are independent of each other, Ticketed, which appears only when a tracker is connected, and Outdated, for a mark that holds for an older version than the approved one) is section 4 of the product plan (see [product.md](product.md)). Use these terms in code, docs and UI. Avoid terms that mean everything and nothing, such as "spec", "requirement", "verification" and "drift".
- **Context:** one context. [CONTEXT.md](../../CONTEXT.md) defines the terms that need a repository-local definition, such as Rulark Cloud and hosted Rulark.
- **Decisions:** architecture decisions are ADRs in [docs/adr](../adr), numbered `NNNN-<slug>.md`. Read the ADRs that govern a change before changing code.
