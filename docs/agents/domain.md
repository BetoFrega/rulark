# Domain documentation

- **Vocabulary:** the canonical product vocabulary (Rule, Area, Delta, the status ladder Approved → Ticketed → Merged → Deployed → Tested, where Ticketed appears only when a tracker is connected, Outdated) is section 4 of the product plan (see [product.md](product.md)). Use these terms in code, docs and UI. Avoid terms that mean everything and nothing, such as "spec", "requirement", "verification" and "drift".
- **Context:** one context. A `CONTEXT.md` at the repository root is created when a term needs a repository-local definition; it does not exist yet.
- **Decisions:** architecture decisions are ADRs in [docs/adr](../adr), numbered `NNNN-<slug>.md`. Read the ADRs that govern a change before changing code.
