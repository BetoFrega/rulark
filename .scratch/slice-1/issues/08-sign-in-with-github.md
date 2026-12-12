# 08: Sign in with GitHub before using Rulark on the Workers entry

## Action and scope
On the Workers entry, Rulark requires sign-in, as [ADR 0003](../../../docs/adr/0003-hosted-rulark-for-rulark.md) decides: Better Auth with GitHub sign-in and an allowlist of GitHub account ids; its `mcp` plugin is the OAuth server MCP clients get their token from, and the web app uses Better Auth's session cookie. Better Auth's tables join Rulark's Drizzle migrations. An approval records the approver's GitHub login. The Node entries keep working on localhost without login.

## Expected output and done criteria
- [x] Without a valid token or session, every route of the Workers entry (web pages, the Approve form, MCP) refuses the request; MCP answers 401 with the discovery metadata MCP clients need.
- [x] An MCP client completes the authorization flow and calls the tools with its token.
- [x] A GitHub account on the allowlist reaches the web app; any other account is refused with a clear page, including one that claimed an allowed account's old login.
- [x] Approving through the web app on the Workers entry records the approver's GitHub login; earlier approvals keep "local user".
- [x] Fitness function: a test requests each route of the Workers entry without credentials and expects a refusal.

## Validation
Tests inside the Workers runtime with GitHub replaced by a stub identity provider. The real GitHub sign-in is checked in ticket 09, on the deployed Worker.

## References
ADR 0003. Decisions: Beto, 2026-12-10 (OAuth inside Rulark, GitHub login; Better Auth); Beto, 2026-12-11 (allowlist by account id). https://better-auth.com/docs/plugins/mcp

## Prerequisites
04.

## Readiness
Done (PR 15).
