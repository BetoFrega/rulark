# ADR 0004: The repository's CI sends Rulark the evidence for each Rule's status

Status: accepted · Date: 2026-12-23 · Decided by: Beto Frega

## Context

Slice 3 ([docs/slices/slice-3.md](../slices/slice-3.md)) shows Merged, Deployed and Tested on each Rule. The facts behind them live outside Rulark: merged pull requests and deployments on GitHub, and test results, which exist only inside the CI run.

Facts considered:
- A GitHub Actions job with `id-token: write` can ask GitHub for a signed token whose claims include `repository_id`, `ref` and `event_name`, with an audience the job chooses ([OIDC reference](https://docs.github.com/en/actions/reference/security/oidc)).
- Rulark signs people in with a GitHub OAuth App ([README](../../README.md#sign-in-on-the-workers-entry)). An OAuth App has no installation and no built-in webhook; a GitHub App has both ([differences](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/differences-between-github-apps-and-oauth-apps)).
- This repository has no deployment recorded on GitHub (checked 2026-12-23). Workers Builds reports each production deploy as a check run named `Workers Builds: rulark` on the commit.
- A workflow cannot rely on running when another app's check run completes: GitHub does not send that event for a commit "associated with GitHub Actions" ([events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#check_run)).

## Decision

1. **The CI sends, Rulark receives.** A workflow in each connected repository sends the evidence to an HTTP route of the hosted Rulark, with a GitHub Actions OIDC token. Rulark accepts it only when the signature, issuer and audience are valid and the `repository_id` and `ref` are those of a connected repository's main branch. Rulark stores no GitHub credential for this. Since slice 6 (Beto Frega, 2026-12-24), a person connects the repository to a product by its name, and the workflow names the product: Rulark accepts the evidence only when both agree. The first evidence accepted fixes the `repository_id`, so a rename keeps the connection and the old name gives nobody access. Several products can have the same repository (Beto Frega, 2026-12-25): each connection fixes the id with its own first evidence, and each accepted report is stored with the product it names and counts only for that one.
2. **A deployment recorded on GitHub proves Deployed**, whatever the host. In this repository, a workflow records one when the Workers Builds check run on `main` succeeds.
3. **Evidence is append-only and records the repository it came from**, in its own tables next to the versions, as [ADR 0002](0002-architecture-slice-1.md) decision 1 planned. The marks are computed from the evidence and the approved versions, and are not stored. One Rulark can hold the Rules of several products (Beto Frega, 2026-12-23), so a deployment or CI run of one repository must not change the marks another repository's evidence supports.
4. **The sender is a script in this repository** for this slice. [ADR 0001](0001-stack.md) plans the public GitHub Action in Rust; it waits until another repository needs it. [ADR 0007](0007-send-status-action.md) replaces this decision.

## Alternatives considered

- A GitHub App with webhooks: another team would connect a repository by installing it, without a pull request. Today it needs a new or extended app, a private key and a webhook secret in Rulark, and the CI would still have to publish the test results.
- Rulark polling the GitHub API: it needs a stored token, since unauthenticated requests are limited to 60 an hour per IP ([rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api)), and a schedule, and the CI would still have to publish the test results.
- Reading the Workers Builds check run as proof of production: each repository would have to say which check means production.
- An address on the product that says which commit is running: it would also show a rollback made outside GitHub, but every product would have to add it.

## Consequences

- The route is open to the internet and is not behind sign-in, so it joins the rate-limited open routes of [ADR 0003](0003-hosted-rulark-for-rulark.md), and the fitness function that requests every route without a token covers it.
- The Node entries, on localhost, do not serve the route, so a local Rulark shows no marks.
- Each connected repository needs the workflow. Revisit the GitHub App when the first outside team connects one.
- Editing the description of a merged pull request reaches Rulark with the next send. Its author can do that too, also when the author has no write access to the repository.
- A rollback made in Cloudflare, outside GitHub, does not change the Deployed mark.
