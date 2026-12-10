# ADR 0003: Rulark's own Rulark runs on Cloudflare Workers with GitHub login

Status: accepted · Date: 2026-12-10 · Decided by: Beto Frega

## Context

Ticket 05 of slice 1 needs two things at once: the PO approves Rules in the web app, and any coding agent reads the approved Rules through MCP. Slice 1 runs on localhost, and neither place where it runs today serves both:

- A Claude Code cloud session starts PostgreSQL inside its container ([scripts/cloud-up.sh](../../scripts/cloud-up.sh)), so the database starts empty in each new session, and the PO cannot reach that container's web app.
- The PO's laptop is not reachable from cloud sessions, so agents there could not read the Rules through MCP.

Facts considered:
- The app already builds and its test suite already passes inside the Workers runtime, with PostgreSQL through Hyperdrive ([ADR 0002](0002-architecture-slice-1.md), decision 6).
- Hyperdrive is included in the Workers Free plan, with 100,000 queries a day (https://developers.cloudflare.com/hyperdrive/platform/pricing/).
- Neon Free gives 1 GB per project; its compute suspends after 5 minutes idle and wakes on the next query, and its plan page does not pause idle projects (https://neon.com/docs/introduction/free-plan). Supabase Free pauses a project after 7 days of low activity until someone resumes it in the dashboard (https://supabase.com/docs/guides/platform/free-plan-pausing).
- Cloudflare documents the Workers OAuth Provider library for remote MCP servers: an authorization server signs the user in, directly or through GitHub, and the MCP server checks each request's token (https://developers.cloudflare.com/agents/model-context-protocol/guides/remote-mcp-server/).

## Decision

1. **Hosting:** Rulark's own Rulark runs on Cloudflare Workers through the existing Workers entry (`src/entry/worker.ts`).
2. **Database:** PostgreSQL on Neon Free, reached through Hyperdrive.
3. **Login:** Rulark has its own OAuth, built with the Workers OAuth Provider library, with GitHub as the identity provider. MCP clients (the claude.ai connector, Claude Code) get a token through the standard MCP authorization flow; the web app uses the same GitHub sign-in. Only GitHub logins on an allowlist get in.
4. **Approver:** an approval records the GitHub login of the person who clicked Approve. Approvals made before login keep "local user" (ADR 0002, amendment of ticket 03).

## Alternatives considered

- Cloudflare Access in front of the Worker, with Access Managed OAuth for MCP clients: no login code in Rulark, but Rulark would not know who approved. Beto chose login inside Rulark.
- An Access service token in a cloud environment secret: machine identity only, and the same unknown approver.
- Rulark on the PO's laptop through a Remote Control session: cloud agents could not read through MCP, so ticket 05 would need a new export feature.
- Supabase Free instead of Neon Free: a week without use pauses the project and takes the MCP endpoint down until the PO resumes it.

## Consequences

- ADR 0002 decision 5 says the server only accepts connections from localhost. That stays true for the Node entries. The Workers entry is public on the internet, so its guarantee becomes: every route answers only a signed-in, allowlisted user. A fitness function proves it by requesting each route without a token and expecting a refusal.
- Login is no longer out of slice 1. Workspaces stay out: there is still one set of Rules.
- Moving off Neon is a `pg_dump` and a new Hyperdrive origin.
- Open for the deploy ticket: where migrations run against Neon (the cloud container's network may not reach it), and how the GitHub OAuth App secret and the allowlist reach the Worker.
