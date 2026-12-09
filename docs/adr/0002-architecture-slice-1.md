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

Origin: writing Rulark's own rules in three shapes. The sentence alone left cases open, and a missing reason invited "fixes".

### 3. Workspaces: not yet
One local user. Seam: all database access goes through one module. When the Cloud comes, the migration is "everything moves to workspace 1".

### 4. Modules: one core, thin adapters
The domain core (Rule, version, approve, Delta) knows nothing about HTTP or MCP. The MCP server and the web app are thin adapters that call the same core. This applies the "two ways to write, same weight" principle and is the seam for the rich web editor and for the Rust CLI through the API.

### 5. Fitness functions (in CI from ticket 02)
- The database itself refuses to change or delete an approved version (trigger), not only the code.
- No MCP tool approves.
- The core imports nothing from the adapters (lint rule).
- The server only accepts connections from localhost.
- Portability checks in section 6.

### 6. Portability: local today, Workers or Kubernetes later
In slice 1 the environment is a local Node process and PostgreSQL via Docker Compose. The Cloud target is chosen when the Cloud comes. So that switching targets does not need a rewrite:
- The Hono app uses only standard web APIs (Request/Response). Each target has a thin entry file: today Node (localhost only); later Workers or a Kubernetes image.
- MCP is served statelessly per request through the SDK's web-standard handler, which runs on Node, Workers, Deno and Bun (https://ts.sdk.modelcontextprotocol.io/v2/classes/_modelcontextprotocol_server.server_streamableHttp.WebStandardStreamableHTTPServerTransport.html).
- The database is reached through Drizzle with the `pg` driver (node-postgres), the documented path for Workers via Hyperdrive with `nodejs_compat` (https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-drivers-and-libraries/drizzle-orm). Postgres.js is out, since it is not supported in that combination.
- No file system, no in-memory state between requests, configuration passed in from the entry file, migrations as a separate command.

Portability fitness functions (in CI from ticket 02):
- The test suite runs twice: on Node and inside the Workers runtime (`@cloudflare/vitest-plugin`), with local PostgreSQL through Hyperdrive.
- CI builds the Workers bundle (`wrangler deploy --dry-run`) and the Node image (`docker build`).
- A lint rule forbids `node:*`, Node-only modules and `process.env` outside the Node entry file.
- A test sends each request to a new app instance, which catches in-memory state between requests.

## Consequences

- Who approved and when are explicit columns on the version.
- Workspaces and example ids become future migrations, each in one place.
