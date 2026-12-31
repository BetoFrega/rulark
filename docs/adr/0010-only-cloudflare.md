# ADR 0010: Rulark runs only on Cloudflare

Status: accepted, not yet implemented · Date: 2026-12-30 · Decided by: Beto Frega

## Context

[ADR 0002](0002-architecture-slice-1.md), decision 6, kept Rulark portable to Kubernetes and built it on PostgreSQL. Rulark Cloud's database, Neon Free, stops every space when its monthly compute quota ends. [The migration plan](../slices/cloudflare-migration.md) has the measurements.

## Decision

1. **Rulark Cloud and every hosted Rulark run on Cloudflare Workers**, with one SQLite Durable Object per space and one D1 database for what spaces share. Hosting a Rulark requires a Cloudflare account.
2. **Sign-in, sessions and agent tokens are checked on every request**, so ending a session or revoking an agent takes effect at once. The Worker runs near the person and gets what a page needs in one call to a space's object, which runs next to the database and reads the sign-in there itself. A page of a Rule took a median of 322 ms from São Paulo this way, in a prototype.
3. **The Node entries, the Docker image, Kubernetes and PostgreSQL go away.**

This replaces decision 6 of ADR 0002, the database and Node server of [ADR 0001](0001-stack.md), the database of [ADR 0003](0003-hosted-rulark-for-rulark.md) and the schema per space of [ADR 0005](0005-spaces-in-separate-schemas.md), once the migration is done. Until then those describe what runs.

## Alternatives considered

- Keep PostgreSQL on Neon Launch: no migration and faster requests, with a monthly bill and one database for every space.
- The Worker placed next to the database: no change in how pages read, and a median of 1,183 ms for the same page. Beto Frega replaced it with the one call on 2026-12-31.
- Sign-in carried in a signed cookie or token: about 200 ms, with revoking delayed until it expires.
- Also run outside Cloudflare, on SQLite through libSQL or still on PostgreSQL: keeps Docker, at the price of a second runtime and, with PostgreSQL, every schema change written twice.

## Consequences

- A team that will not use Cloudflare cannot run Rulark.
- Running Rulark on one's own machine uses the local runtime of Wrangler, which needs no Cloudflare account.
