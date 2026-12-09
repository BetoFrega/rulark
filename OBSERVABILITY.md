# Observability baseline

## 1. Scope

Today Rulark runs as one local Node process for one person (slice 1), with PostgreSQL. There is no deployed service, so there are no alerts, dashboards or on-call. This baseline covers what a maintainer needs to diagnose a local failure. Revisit it when the Cloud or any shared deployment exists.

In scope: the HTTP server, the MCP endpoint, the web app, database access and migrations.

## 2. Required outcomes

- When an MCP tool call or web request fails, the server's output says which operation failed, with which Rule id when there is one, and why, without adding instrumentation first.
- Expected domain outcomes (blank input, unknown Rule id) are returned to the caller as clear errors and are not logged as faults.

## 3. Signals and correlation

- Logs only, as one JSON object per line on stderr. Metrics and traces wait for a deployed service.
- Each log has a constant `event` name (for example `mcp.tool_failed`) and puts variable data in fields: `ruleId`, `tool`, `error` (message and stack).
- An unexpected fault is logged once, at the boundary that turns it into a response (the MCP handler or the web route), not where it is thrown.
- Correlation: a single process with no downstream services needs no correlation id yet. When a second system joins (tracker, GitHub, CI in slices 2 and 3), carry one id per operation through it and add it here.

## 4. Data safety and cost

- Never log connection strings, credentials or tokens.
- Rule text is the user's product content: do not log it; log the Rule id.
- No routine per-request logs.

## 5. Alerts and response

None while Rulark runs only locally.

## 6. Verification

- Code review checks new logs against sections 3 and 4.
- A test covers that an unexpected fault in an MCP tool reaches the client as an error and is logged once.

## 7. Exceptions

Record the rule, reason, owner and review condition in the PR that needs it.
