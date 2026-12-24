# 09: Deploy Rulark's own Rulark to Cloudflare Workers with Neon

## Action and scope
Deploy the Workers entry to the maintainer's Cloudflare account, with PostgreSQL on Neon Free through Hyperdrive ([ADR 0003](../../../docs/adr/0003-hosted-rulark-for-rulark.md)). Workers Builds runs `npm run deploy`, which migrates Neon and then deploys (ADR 0003, Beto 2026-12-12). The repository's Claude Code plugin connects to the deployed `/mcp`, so cloud sessions get its MCP tools (Beto, 2026-12-12).

## Expected output and done criteria
- [x] The Worker is deployed and its database is migrated; a later deploy runs pending migrations the same way. Workers Builds runs `npm run deploy` (migrate, then `wrangler deploy`); build c9acbab5 applied the migrations and deployed version f2bf22d7 (2026-12-12).
- [x] The PO signs in with GitHub on the deployed web app and sees the Rule list.
- [x] A fresh Claude Code cloud session reads Rules through the plugin.
- [x] Data survives a redeploy.
- [x] The README says how Rulark's own Rulark is deployed and reached.
- [x] OBSERVABILITY.md covers the deployed Worker (§1 asks for this revisit once a shared deployment exists): where its logs go and for how long (Workers Logs); which security refusals are signals (refused logins, allowlist refusals on MCP, client registrations); a route or operation field on `auth.message`; and whether a correlation id crosses the GitHub sign-in (§3).
- [x] The public auth endpoints are rate-limited, so anonymous dynamic client registration (`POST /api/auth/oauth2/register`) cannot fill the Neon Free database: the Workers Rate Limiting binding, 30 requests a minute per IP on every open route (Beto, 2026-12-12). Better Auth's built-in limit is off on the Worker today (it turns on only with `NODE_ENV=production`, and its memory store does not outlive a request).

## Validation
The PO signs in and approves a Rule; a new cloud session reads it through MCP.

## Human steps (the maintainer)
- Create the Neon project and give its connection string to Hyperdrive.
- Create the GitHub OAuth App and store its secret in the Worker.
- Confirm the GitHub account ids for `ALLOWED_GITHUB_IDS` (an agent can read them from `https://api.github.com/users/<login>`).
- Allow `rulark.frega.workers.dev` in the cloud environment's network settings, and sign in once through `/mcp`.

## References
ADR 0003. Decisions: Beto, 2026-12-10 (Cloudflare, Neon Free, OAuth inside Rulark).

## Prerequisites
08.

## Readiness
Done.

## Comments
- 2026-12-23: evidence for the three criteria that were still open. The PO approved RULARK-001 to RULARK-019 in the deployed web app on 2026-12-22. All 19 were still approved when read through MCP after the deploy of 2026-12-23 (PR 26). The README covers the deploy in "Deploying Rulark's own Rulark" and access in "Claude Code plugin".
