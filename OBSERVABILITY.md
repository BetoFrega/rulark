# Observability baseline

## 1. Scope

Rulark runs in two places, both for one maintainer, with no alerts, dashboards or on-call:

- Locally, as a Node process with PostgreSQL (slice 1).
- As Rulark's own Rulark on Cloudflare Workers, with PostgreSQL on Neon through Hyperdrive and sign-in on every route except Rulark Cloud's home page ([ADR 0003](docs/adr/0003-hosted-rulark-for-rulark.md)).

This baseline covers what the maintainer needs to diagnose a failure in either. Revisit it when other teams use Rulark Cloud.

In scope: the HTTP server, the MCP endpoint, the web app, sign-in, database access and migrations.

## 2. Required outcomes

- When an MCP tool call or web request fails, the server's output says which operation failed, with which Rule id when there is one, and why, without adding instrumentation first.
- Expected domain outcomes (blank input, unknown Rule id) are returned to the caller as clear errors and are not logged as faults.

## 3. Signals and correlation

- Logs only, as one JSON object per line on stderr. Metrics and traces wait until other teams use Rulark Cloud.
- On Workers, Workers Logs keeps these lines (`observability` in the Wrangler configuration), attached to the invocation that wrote them. Each invocation log also records the request's method, path and response status, so the invocation is what ties a fault to its route.
- Each log has a constant `event` name (for example `mcp.tool_failed`) and puts variable data in fields: `ruleId`, `tool`, `error` (message and stack).
- An unexpected fault is logged once, at the boundary that turns it into a response (the MCP handler or the web route), not where it is thrown.
- Security refusals are read from invocation logs, not logged by Rulark: a rate-limited open route answers 429; a GitHub account off the allowlist lands on `GET /sign-in?error=LOGIN_NOT_ALLOWED` with 403 (anyone can open that URL, so it hints rather than proves); a token whose account left the allowlist gets 403 on `/mcp`; an agent that reaches no space, because its access was canceled, it was authorized before spaces were ticked or the person left them, gets 401 there, and Rulark deletes the consent and tokens of one left without spaces; refused evidence for the marks gets 401 or 403 on `POST /status-evidence`, and the CI job that sent it fails with the reason; a GitHub delivery without the signature of the app's secret gets 401 on `POST /github-webhook`, and GitHub lists each delivery with its answer on the settings page of the app; a person without the role for an action gets 403 on the web, or 422 when the action moves Rules, and over MCP a tool error inside a 200, which leaves no trace; a signed-in person in no space gets 403 on every page that needs data, as an account that left the allowlist does, and a tool error over MCP, and only a missing row in `space_members` tells the two apart; a client registration answers 201 on `POST /api/auth/oauth2/register`. A person the operator blocked gets 403 on every signed-in page and on `/mcp`, and `users.blocked_at` tells it apart; a blocked space gets 403 on the web and on `POST /status-evidence`, a tool error over MCP, which leaves no trace, and has `spaces.blocked_at`. Logging them again would add a line per refused request, which an attacker controls.
- Better Auth's own messages are logged as `auth.message`, with its level, message and error. Its logger gets no request, so the invocation log gives the route.
- Correlation: GitHub sign-in spans two requests (the sign-in form and GitHub's callback), which Better Auth ties together with its signed state; one maintainer needs no correlation id across them yet. Evidence from the CI arrives in one request, and its stored rows have the product, the repository and the GitHub Actions run (no product only in old rows whose repository no connection held by GitHub's id when a migration filled the others in). A delivery of the GitHub App is answered in one request, and `X-GitHub-Delivery` names it in GitHub and in the log. When a tracker joins, carry one id per operation through it and add it here.
- Once a day a cron trigger runs Rulark Cloud's erasure (`src/cloud/worker.ts`), with no request to attach to. It logs `waitlist.erased` with how many people it erased, when any, and `waitlist.erase_failed` with the error.

## 4. Data safety and cost

- Never log connection strings, credentials or tokens.
- The address of an invite link has its token. Workers Logs hides it in the invocation log, because the parameter is named `token` and the value is 64 hexadecimal digits ([what it redacts](https://developers.cloudflare.com/workers/observability/logs/workers-logs/#fetch-request-data)); keep both. Rulark's own logs have only the path.
- A product, or a Rule of a product, that the person cannot see gets the same answer as one that does not exist, so the refusal cannot tell which it was. To tell them apart, read `products.restricted`, `space_members.whole` and `product_members`.
- An invite email that could not be sent is logged as `invite.email_failed` with the error's code and name only, because its message can quote the person's address.
- Checks of pull requests log `pr_check.delivery_failed` with GitHub's delivery id, the event and the repository; `pr_check.refresh_failed` with the space and the prefixes of the products, when the checks could not follow a change; `pr_check.failed` with the repository and the pull request that GitHub refused a check for; and `pr_check.not_configured` with the secrets still missing.
- Erasing a space, by the daily run or right away, logs `space.erased` with the space's id, or `space.erasure_failed` with the id and the error; the space then stays due for the next run.
- The same daily run erases expired sessions, confirmations and invite addresses, and logs `expired_records.erasure_failed` with the error when it cannot.
- A deletion email that could not be sent is logged as `deletion.email_failed`, with the id of the space and the same fields as `invite.email_failed`.
- A deleted account is logged as `account.deleted` with how many spaces went with it, and no login or id. An email that could not be sent for it is logged as `account.deletion_email_failed`, like the invite's.
- Rulark Cloud logs a confirmation or a let-in email that could not be sent as `email.send_failed`, also with the code and name only. The link that confirms an address has its token as the invite link does, so Workers Logs hides it too.
- Rule text is the user's product content: do not log it; log the Rule id.
- No routine per-request logs from Rulark; Workers Logs records one invocation log per request on its own.
- Workers Logs on the Free plan keeps 200,000 events a day for 3 days (https://developers.cloudflare.com/workers/observability/logs/workers-logs/#pricing). Cloudflare moved Workers Logs to Cloudflare Observability pricing on 2026-12-01; check the current limits there before relying on them.

## 5. Alerts and response

None. The maintainer opens the Worker's Observability tab in the Cloudflare dashboard when something fails.

## 6. Verification

- Code review checks new logs against sections 3 and 4.
- A test covers that an unexpected fault in an MCP tool reaches the client as an error and is logged once.

## 7. Exceptions

Record the rule, reason, owner and review condition in the PR that needs it.
