# ADR 0003: Rulark's own Rulark runs on Cloudflare Workers with GitHub login

Status: accepted · Date: 2026-12-10 · Decided by: Beto Frega · Revised 2026-12-10 by Beto Frega, before implementation: Better Auth replaces the Workers OAuth Provider · Revised 2026-12-11 by Beto Frega: the allowlist lists GitHub account ids instead of logins

## Context

Ticket 05 of slice 1 needs two things at once: the PO approves Rules in the web app, and any coding agent reads the approved Rules through MCP. Slice 1 runs on localhost, and neither place where it runs today serves both:

- A Claude Code cloud session starts PostgreSQL inside its container (through the plugin's start-up script, removed on 2026-12-12), so the database starts empty in each new session, and the PO cannot reach that container's web app.
- The PO's laptop is not reachable from cloud sessions, so agents there could not read the Rules through MCP.

Facts considered:
- The app already builds and its test suite already passes inside the Workers runtime, with PostgreSQL through Hyperdrive ([ADR 0002](0002-architecture-slice-1.md), decision 6).
- Hyperdrive is included in the Workers Free plan, with 100,000 queries a day (https://developers.cloudflare.com/hyperdrive/platform/pricing/).
- Neon Free gives 1 GB per project; its compute suspends after 5 minutes idle and wakes on the next query, and its plan page does not pause idle projects (https://neon.com/docs/introduction/free-plan). Supabase Free pauses a project after 7 days of low activity until someone resumes it in the dashboard (https://supabase.com/docs/guides/platform/free-plan-pausing).
- Better Auth (stable 1.7) signs users in with GitHub, keeps web sessions, and with its `mcp` plugin is the OAuth server MCP clients use (https://better-auth.com/docs/plugins/mcp). It stores its state in our PostgreSQL through its Drizzle adapter (https://better-auth.com/docs/adapters/drizzle), and Hono keeps an example of it on Cloudflare Workers (https://hono.dev/examples/better-auth-on-cloudflare).
- Cloudflare's Workers OAuth Provider covers only the MCP side and keeps its state in Workers KV (https://github.com/cloudflare/workers-oauth-provider).

## Decision

1. **Hosting:** Rulark's own Rulark runs on Cloudflare Workers through the existing Workers entry (`src/entry/worker.ts`). Since [ADR 0008](0008-cloud-code-in-its-own-folder.md), `src/cloud/worker.ts` wraps that entry.
2. **Database:** PostgreSQL on Neon Free, reached through Hyperdrive.
3. **Login:** Rulark has its own login, built with Better Auth: GitHub sign-in, a session cookie for the web app, and the `mcp` plugin as the OAuth server for MCP clients (Claude Code, through the repository's plugin). Its tables live in Rulark's PostgreSQL. Only GitHub accounts on an allowlist get in. The allowlist lists numeric GitHub account ids: after a rename, GitHub lets anyone claim the old login (https://docs.github.com/en/account-and-profile/setting-up-and-managing-your-personal-account-on-github/managing-personal-account-settings/changing-your-github-username), and an allowlist of logins would let that person in.
4. **Approver:** an approval records the GitHub login of the person who clicked Approve. Approvals made before login keep "local user" (ADR 0002, amendment of ticket 03).

## Alternatives considered

- Cloudflare Access in front of the Worker, with Access Managed OAuth for MCP clients: no login code in Rulark, but Rulark would not know who approved. Beto chose login inside Rulark.
- An Access service token in a cloud environment secret: machine identity only, and the same unknown approver.
- Rulark on the PO's laptop through a Remote Control session: cloud agents could not read through MCP, so ticket 05 would need a new export feature.
- Workers OAuth Provider (chosen first, replaced on 2026-12-10 before any code): it covers only MCP, so the web session would be code of our own, and its KV storage ties login to Workers, against ADR 0002's portability.
- An allowlist of GitHub logins (chosen first, replaced on 2026-12-11 before deploy): readable in the configuration, but open to whoever claims an allowed login after its owner renames. A unique login column would block that too, and was not chosen.
- Supabase Free instead of Neon Free: a week without use pauses the project and takes the MCP endpoint down until the PO resumes it.

## Consequences

- ADR 0002 decision 5 says the server only accepts connections from localhost. That stays true for the Node entries. The Workers entry is public on the internet, so its guarantee becomes: every route answers only a signed-in, allowlisted user. A fitness function proves it by requesting each route without a token and expecting a refusal.
- Login is no longer out of slice 1. Workspaces stay out: there is still one set of Rules.
- Moving off Neon is a `pg_dump` and a new Hyperdrive origin.
- Login state is in PostgreSQL, so the Node entry could use the same login later; today it stays on localhost without login.
- On Workers, registering a client by URL (Client ID Metadata Documents) needs a fetch transport we provide; dynamic client registration does not. Claude Code registers through dynamic client registration when the server does not offer Client ID Metadata Documents ([Claude Code MCP docs](https://code.claude.com/docs/en/mcp)).
- Rate limit (Beto, 2026-12-12): the routes anyone can call are limited per IP (per /64 for IPv6), in each Cloudflare location, with the Workers Rate Limiting binding, so refused requests never reach Better Auth's endpoints or write to the database. The binding is a Workers API, so the Worker entry passes the limit into `createApp`; the Node entries, on localhost, have none.
- Deploy (Beto, 2026-12-12): Workers Builds, connected to the repository, runs `npm run deploy` on each push to `main`. That script applies pending migrations to Neon with a build secret `DATABASE_URL`, then runs `wrangler deploy`, so a failed migration stops the deploy. The deploy does not wait for CI; `main` only receives pull requests whose CI passed. The GitHub OAuth App secret and `BETTER_AUTH_SECRET` are Worker secrets set in the Cloudflare dashboard; the allowlist and the other non-secret settings are `vars` in `wrangler.jsonc`.
- Hyperdrive query cache (Beto, 2026-12-12): off. Hyperdrive does not invalidate a cached read when the Worker writes (https://developers.cloudflare.com/hyperdrive/concepts/query-caching/), and nearly every read in Rulark follows a write: Better Auth reads a new client's resource links during registration and again during authorization, so the cached empty result refused the first MCP sign-in with `invalid_target`. With the cache off, Hyperdrive still pools connections. Builds for preview branches are off too: they ran the production build command, `npm run deploy`.
- Home page (Beto, 2026-12-24): on Rulark Cloud ([terms](../../CONTEXT.md)), its Worker (`src/cloud/worker.ts`) answers `/` to anyone without a session, with a page that explains Rulark ([CLOUD-001](https://rulark.frega.dev/rules/CLOUD-001)). It is the exception to "every route answers only a signed-in, allowlisted user" above. The page shows no stored data. Without a session cookie, the Worker answers it before it connects to the database, so a visitor does not start Neon; with the cookie of a session that ended, it does so after the app finds no session. Every other instance keeps the sign-in page there.
- Address (Beto, 2026-12-24): https://rulark.frega.dev, a Workers custom domain declared in `wrangler.jsonc`. Bot Fight Mode of the frega.dev zone stays off (Beto, 2026-12-30): it challenged GitHub's runners on the CI evidence route (2026-12-25), and on the free plan no rule can exempt them. The former workers.dev address (`FORMER_URL` there) stays on: its pages redirect, while MCP, OAuth and the CI evidence route keep answering there as that address. A redirect would not do for those: tokens name the address they were made for, and an MCP client drops its token on a redirect to another host. The GitHub OAuth App therefore lists the callback URL of both addresses. To retire the former address, first move the callers that name it: the CI workflows of the connected repositories, installed copies of the plugin, and links. Workers Logs keep only a few days, so a quiet log does not prove that nobody uses it.
- Public Rules (Beto, 2026-12-29): on Rulark Cloud, its Worker answers `/public/products/RULARK` and `/public/rules/<id>` to anyone, with the approved Rules of the product RULARK in the maintainer's space ([RULARK-208](https://rulark.frega.dev/rules/RULARK-208), [RULARK-209](https://rulark.frega.dev/rules/RULARK-209)), a second exception to "every route answers only a signed-in, allowlisted user" and to [ADR 0005](0005-spaces-in-separate-schemas.md), decision 3, since nobody is there to check. The space and the product are fixed in the code, and the read copies the public fields by name. Each request reads the current data, so these pages open only after Rulark leaves Neon, whose free compute visitors would use up (Beto, 2026-12-30). The entry of a hosted Rulark gives `src/cloud` the database and the per-IP limit, counted apart from the sign-in routes.
