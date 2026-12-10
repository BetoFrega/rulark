# 08: Sign in with GitHub before using Rulark on the Workers entry

## Action and scope
On the Workers entry, Rulark requires sign-in, as [ADR 0003](../../../docs/adr/0003-hosted-rulark-for-rulark.md) decides: an OAuth authorization server built with the Workers OAuth Provider library, with GitHub as the identity provider and an allowlist of GitHub logins. MCP clients get a token through the MCP authorization flow; the web app uses the same GitHub sign-in. An approval records the approver's GitHub login. The Node entries keep working on localhost without login.

## Expected output and done criteria
- [ ] Without a valid token or session, every route of the Workers entry (web pages, the Approve form, MCP) refuses the request; MCP answers 401 with the discovery metadata MCP clients need.
- [ ] An MCP client completes the authorization flow and calls the tools with its token.
- [ ] A GitHub login on the allowlist reaches the web app; any other login is refused with a clear page.
- [ ] Approving through the web app on the Workers entry records the approver's GitHub login; earlier approvals keep "local user".
- [ ] Fitness function: a test requests each route of the Workers entry without credentials and expects a refusal.

## Validation
Tests inside the Workers runtime with GitHub replaced by a stub identity provider. The real GitHub sign-in is checked in ticket 09, on the deployed Worker.

## References
ADR 0003. Decision: Beto, 2026-12-10 (OAuth inside Rulark, GitHub login). https://developers.cloudflare.com/agents/model-context-protocol/protocol/authorization/

## Prerequisites
04.

## Readiness
Ready.
