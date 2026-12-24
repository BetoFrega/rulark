# ADR 0001: Server and web stack for slice 1

Status: accepted · Date: 2026-12-09 · Decided by: Beto Frega

## Context

Slice 1 ([docs/slices/slice-1.md](../slices/slice-1.md)) needs, in one local process, an MCP server for reading and writing, a simple web app (Rule list, diff between versions, Approve button) and PostgreSQL. The goal is to use Rulark to manage Rulark itself as soon as possible.

Facts considered:
- The official MCP SDKs for TypeScript, Python, Go, C#, Rust and Ruby are all Tier 1 (https://modelcontextprotocol.io/docs/sdk.md), so the SDK does not decide the language.
- The maintainer's other projects are in TypeScript.
- The rich web editor planned for the MVP needs TypeScript in the browser anyway.
- A single binary and instant start-up matter for the pieces that run on a developer's machine and in the customer's CI: the `rulark init` CLI and the GitHub Action, planned for slice 3.

## Decision

- Server and web app in **TypeScript on Node**.
- **Hono** serves the pages (server-rendered JSX) and the MCP endpoint (Streamable HTTP) in one process, listening on localhost only.
- **Official TypeScript MCP SDK.**
- **PostgreSQL** via Docker Compose; **Drizzle** for schema and migrations.
- The CLI and the GitHub Action, when they come, will be written in **Rust**. [ADR 0007](0007-send-status-action.md) replaces this for the Action, which is in TypeScript.

## Alternatives considered

- TypeScript everywhere, CLI included: the CLI would need Node installed on the developer's machine.
- Rust on the server (axum, Rust SDK, sqlx): the compiler catches agent mistakes early, but the loop is slower and the rich web app would need a second language or a Rust web framework.
- Python (FastAPI): the rich web editor would need JavaScript, so two languages.
- Go: single binary, but not a language the maintainer uses, and the rich UI would become a separate project.

## Consequences

- Public self-host will be a Node image plus PostgreSQL, not a single binary.
- The repository will have two languages from slice 3 on.
- Revisit if self-host becomes a priority before the Cloud, or if the maintainer prefers to review Rust on the server.
