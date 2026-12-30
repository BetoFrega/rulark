# ADR 0009: A GitHub App of each Rulark checks pull requests, and stores nothing about them

Status: accepted · Date: 2026-12-30 · Decided by: Beto Frega (the GitHub App)

## Context

A pull request can build a Rule version that no person approved, and nothing says so before it merges. Rulark should show this on the pull request, and each team should decide whether it blocks the merge (RULARK-180 to RULARK-189).

Facts considered:
- Only a GitHub App can create check runs ([checks](https://docs.github.com/en/rest/guides/using-the-rest-api-to-interact-with-checks)).
- An approval happens in Rulark, where GitHub sends no event. Something in Rulark has to tell GitHub.
- A connection is proved once a CI run of the repository reaches the space, and a proved repository connects in one space alone (RULARK-053, [ADR 0004](0004-status-evidence-from-ci.md)).

## Decision

1. **Each Rulark has its own GitHub App**, configured with three secrets. A Rulark without them has no webhook route and checks nothing.
2. **Only a proved connection gets checks.** The shared table of repositories says which space has proved the repository of a delivery. A typed name is not enough, or anyone could put checks on a repository they do not own.
3. **Nothing about a pull request is stored.** The installation comes from the delivery or from GitHub's API, the open pull requests come from GitHub, and the result is computed from the Rules, the takes and the two choices of each product (RULARK-204, RULARK-212).
4. **After a change to a Rule or to those choices, Rulark checks the open pull requests of its product's repository**, once the response is sent, on a database connection of its own.
5. **The check reads no text of a Rule**, so it needs no key of the space. It names a product only when the product is not restricted.
6. **Each token is for one repository**, with permission to write checks and read pull requests.
7. **The webhook route has no rate limit**, an exception to [ADR 0003](0003-hosted-rulark-for-rulark.md): GitHub delivers in bursts from few addresses, and a refused delivery is not sent again. A delivery without the app's signature is refused before any query of the route, and its body is capped at 25 MB.

## Alternatives considered

- A GitHub Actions job that asks Rulark: no app and no private key, but it stays red after an approval until someone runs it again, a pull request from a fork gets no token, and the author of a pull request can edit the job.
- Storing each checked pull request: fewer calls to GitHub after an approval, at the cost of tables to keep in step with GitHub.

## Consequences

- Rulark holds a private key that can write checks and read pull requests in each repository that installed the app.
- Each change to a Rule of a proved, connected product makes calls to GitHub: one to find the installation, one for a token, one for each 100 open pull requests, and one for each pull request that names the Rule.
- A refresh that fails is logged as `pr_check.refresh_failed` and not tried again. The check keeps its old result until the pull request changes, another Rule of the product changes or someone presses Re-run.
- GitHub does not send a failed delivery again. A pull request left without a check gets one at its next push or description change, or when someone sends the delivery again from the app's settings.
- A Worker has a limited time after its response, and a limited number of calls per request. A repository with many open pull requests could have some left with an old result. Not measured.
