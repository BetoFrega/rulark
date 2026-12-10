# 09: Deploy Rulark's own Rulark to Cloudflare Workers with Neon

## Action and scope
Deploy the Workers entry to the maintainer's Cloudflare account, with PostgreSQL on Neon Free through Hyperdrive ([ADR 0003](../../../docs/adr/0003-hosted-rulark-for-rulark.md)). Decide and document where migrations run against Neon and how secrets (GitHub OAuth App, allowlist) reach the Worker. Connect Rulark to claude.ai as a connector so cloud sessions get its MCP tools.

## Expected output and done criteria
- [ ] The Worker is deployed and its database is migrated; a later deploy runs pending migrations the same way.
- [ ] The PO signs in with GitHub on the deployed web app and sees the Rule list.
- [ ] A fresh Claude Code cloud session reads Rules through the claude.ai connector.
- [ ] Data survives a redeploy.
- [ ] The README says how Rulark's own Rulark is deployed and reached.
- [ ] OBSERVABILITY.md covers the deployed Worker: where its logs go and for how long (Workers Logs), and whether sign-in refusals are logged (OBSERVABILITY.md §1 asks for this revisit once a shared deployment exists).

## Validation
The PO signs in and approves a Rule; a new cloud session reads it through MCP.

## Human steps (the maintainer)
- Create the Neon project and give its connection string to Hyperdrive.
- Create the GitHub OAuth App and store its secret in the Worker.
- Add the Rulark connector in claude.ai.

## References
ADR 0003. Decisions: Beto, 2026-12-10 (Cloudflare, Neon Free, OAuth inside Rulark).

## Prerequisites
08.

## Readiness
Blocked by 08.
