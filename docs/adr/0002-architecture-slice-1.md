# ADR 0002: Architecture for slice 1

Status: accepted · Date: 2026-12-09 · Decided by: Beto Frega

## Context

Slice 1 ([docs/slices/slice-1.md](../slices/slice-1.md)) stores Rulark's own Rules, written through MCP and approved in the web app. Guideline: **evolutionary architecture**. Decide only what the slice uses, leave seams where change is already visible, and guard the important properties with automated checks (fitness functions).

## Decisions

### 1. Storage: state with immutable versions
A `rules` table and a `rule_versions` table. An approved version never changes. A Rule has at most one pending version; changing it again replaces the pending one. The Delta is computed by comparing two approved versions.

Seam: external signals (PR, deploy, test) in slice 3 go into their own append-only table. If Enterprise audit needs an event log, it starts there, without rewriting versions.

Rejected: an event log with projections. It gives full audit, but needs projections and event versioning before first use.

### 2. Shape of a Rule: sentence, examples and reason
- **Sentence** (required): the behavior, checkable as "the product does this or it doesn't".
- **Examples** (optional): an ordered list of free text in Given / When / Then form. No strict Gherkin, no parser.
- **Reason** (optional): why the rule exists, so nobody "fixes" it.

All of it is part of the version: changing an example or the reason creates a new version.

Seam: examples get their own ids when the Tested rung starts counting tested examples. The reason for a *change* belongs to the Delta (slice 2), not to the Rule.

Origin: exploring with Rulark's own rules, where the sentence alone left cases open and a missing reason invited "fixes".

### 3. Workspaces: not yet
One local user. Seam: all database access goes through one module. When the Cloud comes, the migration is "everything moves to workspace 1".

### 4. Modules: one core, thin adapters
The domain core (Rule, version, approve, Delta) knows nothing about HTTP or MCP. The MCP server and the web app are thin adapters that call the same core. This applies the "two ways to write, same weight" principle (product plan, section 3) and is the seam for the rich web editor and for the Rust CLI through the API.

### 5. Fitness functions (in CI from ticket 02)
(One more, for portability, in section 6.)
- An approved version cannot be changed, and the database itself guarantees it, not only the code.
- No MCP tool approves.
- The core imports nothing from the adapters.
- The server only accepts connections from localhost.

### 6. Portability: local today, Workers or Kubernetes later
In slice 1 the environment is a local Node process and PostgreSQL via Docker Compose. The Cloud target is chosen when the Cloud comes. So that switching targets does not need a rewrite:
- The Hono app uses only standard web APIs (Request/Response). Each target has a thin entry file: today Node (localhost only); later Workers or a Kubernetes image.
- MCP uses the official SDK's `WebStandardStreamableHTTPServerTransport` in stateless mode. It runs on Node, Workers, Deno and Bun (https://ts.sdk.modelcontextprotocol.io/v2/classes/_modelcontextprotocol_server.server_streamableHttp.WebStandardStreamableHTTPServerTransport.html).
- The database is reached through Drizzle with the `pg` driver (node-postgres), the documented path for Workers via Hyperdrive with `nodejs_compat` (https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-drivers-and-libraries/drizzle-orm). Postgres.js is out, since it is not supported in that combination.
- No file system, no in-memory state between requests, configuration passed in from the entry file, migrations as a separate command.

Portability fitness functions (in CI from ticket 02):
- The test suite runs twice: on Node and inside the Workers runtime (`@cloudflare/vitest-pool-workers`), with local PostgreSQL through Hyperdrive. A single entry file imports all tests, so the runtime setup is paid only once.
- CI builds the Workers bundle (`wrangler deploy --dry-run`) and the Kubernetes image (`docker build`).
- A lint rule forbids `node:*`, `fs` and `process.env` outside the entry files.
- A test sends each request to a new app instance, which catches in-memory state between requests.

## Consequences

- Who approved and when are explicit columns on the version.
- Workspaces and example ids become future migrations, each in one place.

## Amendments

Changes made while implementing ticket 02. The decisions above stay as accepted; these record how the implementation differs.

- 2026-12-09, ticket 02: `@cloudflare/vitest-pool-workers` is deprecated; its successor `@cloudflare/vitest-plugin` runs the Workers suite.
- 2026-12-09, ticket 02: MCP is served through the SDK's `createMcpHandler`, which wraps the web-standard transport and builds a new server per request (stateless).
- 2026-12-09, ticket 02: the lint rule is stricter than written. Only the Node entry files (`src/entry/node.ts`, `src/entry/node-main.ts`) are exempt; the Workers entry is checked too. Besides `node:*` and `fs`, it forbids the other Node-only modules the code could reach (`net`, `http`, `crypto`, `@hono/node-server`, and others listed in `eslint.config.js`).
- 2026-12-09, ticket 02: the database guarantee is a trigger on `rule_versions` that refuses updates and deletes of approved versions.
- 2026-12-09, Claude Code plugin: a third Node entry, `src/entry/node-stdio-main.ts`, serves the same MCP server over the SDK's stdio transport for the plugin in Claude Code cloud sessions. It is Node-only, like the other Node entries, and the lint rule now exempts `src/entry/node*.ts`. The HTTP transport stays the product's MCP endpoint.
- 2026-12-12: the plugin now connects to Rulark's own Rulark over HTTP (ADR 0003), so the stdio entry and the plugin's start-up scripts are removed. Two Node entries remain.
- 2026-12-09, ticket 03 (Beto): slice 1 has no login, so every approval records `approved_by` as "local user". Approvals record the person once login exists; earlier ones keep "local user".
- 2026-12-10, ticket 07 (Beto): a pending version can be withdrawn instead of approved. A version is then pending, approved or withdrawn; a withdrawn version never took effect, stays in the history, and the database trigger refuses to change or delete it, as for approved versions.
- 2026-12-10, [ADR 0003](0003-hosted-rulark-for-rulark.md): Rulark's own Rulark runs on Cloudflare Workers with GitHub sign-in. The localhost-only guarantee of decision 5 stays for the Node entries, and approvals on the Workers entry record the approver's GitHub login instead of "local user".
- 2026-12-22, slice 2 (RULARK-012, RULARK-014): a version also stores the reason for the change, and a pending version can end as replaced, when a change arrives after someone questioned it. A pending version nobody questioned is still overwritten. The database trigger refuses to change or delete a replaced version.
- 2026-12-22, slice 2: questions, moves (icebox, archive and back) and who took a Delta live in their own tables next to the versions. Where a Rule is comes from its latest move, and a Delta nobody took is computed from the approved versions and the takes, so neither is stored twice.
- 2026-12-22, slice 2: approvals, withdrawals, questions, answers, moves, takes and releases record who did them; creating and changing a Rule do not yet. MCP tools take the login from the session's sign-in, never from the call; on the Node entries it is "local user".
- 2026-12-24, slice 4 (RULARK-080, RULARK-082): a Rule belongs to a product and is named by the product's prefix and a number that counts in each product. The row id of `rules` stays, for the other tables and the stored evidence only, so moving the existing Rules to the product Rulark rewrote no version and no evidence. A prefix a product no longer uses stays in `former_prefixes`.
- 2026-12-25 (RULARK-096): the priority of a Rule is a column of `rules`, outside its versions, because setting it needs no approval. It keeps only the current value, without who set it.
- 2026-12-26 (RULARK-119, RULARK-122): a person can withdraw the approval of the version in effect. The version's row still never changes: the withdrawal, and what happens to the version afterwards, are rows of `approval_withdrawals`, which a trigger keeps from being deleted or rewritten. A version's approval in effect is computed from both.
