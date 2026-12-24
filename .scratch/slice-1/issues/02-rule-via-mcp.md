# 02: The agent creates and reads a Rule through MCP

## Action and scope
Local server with PostgreSQL and an MCP server with these tools: create a Rule (Area, sentence, optional examples and reason), list Areas, list Rules, read a Rule. A Rule gets a sequential RULE-ID that is never reused. Every new Rule starts as a pending version. No web app and no approval in this ticket.

## Expected output and done criteria
- [x] Claude Code, configured with the MCP server, creates a Rule and gets its RULE-ID. (Shown on the deployed server, not a local one: see Comments, 2026-12-23.)
- [x] Reading the Rule returns its text and the pending status.
- [x] Blank sentence, blank Area, blank example and unknown RULE-ID return a clear error.
- [x] Restarting the server loses no data (PostgreSQL).
- [x] The server listens on localhost only.
- [x] The domain core is separate from the adapters (ADR 0002).
- [x] Fitness functions in CI: approved version immutable in the database, core does not import adapters, server on localhost only, portability per ADR 0002 section 6 (suite on Node and inside the Workers runtime, `wrangler deploy --dry-run`, `docker build`, lint of `node:*` / Node-only modules / `process.env` outside the Node entry, new app instance per request).

## Validation
Tests call the MCP tools as a client would and check the responses. Demo: in Claude Code, "create the rule X in Area Y", then "read RULARK-001".

## References
Slice 1, acceptance 1 (MCP part), 6 and 7. ADRs 0001 and 0002.

## Prerequisites
01 (stack decided): satisfied.

## Readiness
Done.

## Comments
- 2026-12-10: In a cloud session, `claude -p --plugin-dir ./plugin` connected the plugin's `rulark` server over stdio and listed `create_rule`, `get_rule`, `list_areas` and `list_rules`. An MCP client on `plugin/bin/rulark-mcp` created RULARK-001 in Area "Rules" and read it back as pending. The model turn did not run, because headless Claude Code is not signed in inside the container. The plugin copy that cloud sessions received from the claude.ai account still had the HTTP server and SessionStart hook, so they had no Rulark tools.
- 2026-12-23: the Claude Code demo ran against Rulark's own Rulark instead of a local server: cloud sessions wrote RULARK-001 to RULARK-008 through the `rulark` plugin and read them back (ticket 05).
