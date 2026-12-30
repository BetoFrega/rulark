# Migration: all of Rulark on Cloudflare

Status: plan, not started. Beto Frega decided on 2026-12-30 to run Rulark only on Cloudflare, with Durable Objects and D1 ([ADR 0010](../adr/0010-only-cloudflare.md)).

**Benefit:** one provider, no monthly compute quota that stops every space, and a database per space that grows without a bigger server.
**Baseline:** 39 CU-hours from 12-12 to 12-29 on Neon Free, about 69 of the 100 a month.

## Target

- One SQLite Durable Object per space: its products, Rules, versions, questions, moves, Deltas, evidence, members, roles and invites. The core's work on a space runs inside it.
- One D1 database for what is shared: people, sign-in, agent tokens, and which space has each member, product prefix and repository.
- Sign-in, sessions and agent tokens are checked in D1 on every request, so ending a session or revoking an agent takes effect at once (decided by Beto, 2026-12-30).
- The Worker is placed next to the database, so a request crosses from Brazil once. Each further crossing costs 120 to 150 ms. About 450 ms per request is the estimate; 414–710 ms was measured with 3 D1 queries and one object call.
- A hosted Rulark is the same Workers, Durable Objects and D1. The Node entries, the Docker image, Kubernetes and PostgreSQL go away.
- Rulark on one's own machine runs in Wrangler's local runtime, with no Cloudflare account, on port 8787, without sign-in.

## Latency, measured on 2026-12-30

A throwaway Worker placed near São Paulo (`aws:sa-east-1`, ran in GRU), a Durable Object hinted to `sam` (created in EWR) and a D1 database with primary hint `enam` (served from ORD).

| Operation | ms |
| --- | --- |
| One D1 query from GRU | 146–165 (10 per run, 3 runs) |
| One Durable Object call, no data | 121–130 |
| One call returning 500 rows of 1.5 KB | 190–214, first call of a run 410–580 |
| 3 D1 queries and that call, Worker near the user | 650–1,440 |
| The same, Worker placed next to the database (`aws:us-east-1`), seen from GRU | 414–710 |
| TCP connect from GRU to Neon in São Paulo | 3–7, one of 71 |

Today's page costs about 6 database round trips without sign-in and more with it, so about 50 ms of database time (estimated from the TCP figure, not measured).

## Constraints found

- Neither D1 nor Durable Objects run in South America.
- Drizzle's `transaction()` on a Durable Object keeps the writes of an async operation that throws. `ctx.storage.transaction()` undoes them. `test/durable-object/transactions.do-test.ts` proves both. The core MUST use the second.
- D1 has no interactive transaction. A rule that reads, decides and writes ("a space keeps an administrator", invite limits) MUST run in the space's object.
- What is one transaction today across the shared schema and a space (create a space, reserve a prefix, claim a repository) becomes two steps. Each needs an order that leaves no half state on failure.
- Point-in-time recovery of a Durable Object keeps 30 days. Erasing a space (RULARK-058) leaves its data recoverable by the operator for that long.
- RULARK-050 and CLOUD-002 have Rulark say where it stores the data. That text changes with the move.

## Slices

1. One interface for the core's transaction and queries, still on PostgreSQL. Gate: no `db.transaction` outside it.
2. SQLite schema and the space's object. Gate: the suite passes on the Workers runtime, including the rollback and the approved-version trigger.
3. D1 for the shared data, the Worker placed next to it, and the local entry that replaces the Node ones. Gate: the Rule list measured end to end on a deployed preview, from GRU.
4. Copy and check tool, rehearsed on a Neon branch copy. Gate: see below.
5. Switch, only on Beto's word. After acceptance, remove PostgreSQL, the Node entries and the Docker image.

## What promises Node, Docker, Kubernetes or PostgreSQL

Rules, each needing a new version or a decision before the switch:

| Rule | What changes |
| --- | --- |
| [RULARK-050](https://rulark.frega.dev/rules/RULARK-050) (approved) | Its example notice names Neon. "Run your own Rulark" now needs a Cloudflare account. |
| [CLOUD-002](https://rulark.frega.dev/rules/CLOUD-002) (pending, in refinement) | Same notice, moving to the terms of service. |
| [RULARK-058](https://rulark.frega.dev/rules/RULARK-058) (approved) | Deleting a space leaves it recoverable by the operator for 30 days. Either the Rule says so or only the terms do. |

[RULARK-198](https://rulark.frega.dev/rules/RULARK-198) (pending) keeps its text: it already requires that moving to another database keeps every Rule. RULARK-073 holds as written.

Decision records, replaced by ADR 0010: 0001 (Node server, PostgreSQL), 0002 decision 6 and its Node entries, 0003 (PostgreSQL, Hyperdrive), 0005 (schema per space, roles, row-level security). 0006 point 6 and 0008 name the Node entries and need amending.

Documents and code, changed by the slice that makes each one true: README (requirements, local run, hosted setup, master key, first member in SQL), CONTEXT.md (hosted Rulark), OBSERVABILITY.md (where it runs), the home page's "run it on your machine" section, `npm run local`, `Dockerfile`, `docker-compose.yml`, the Docker build in CI, the Node run of the test suite, and `deploy`/`deploy:hosted`.

## Open pull requests that change the database

| Pull request | Recommendation |
| --- | --- |
| #71 repository in one space | Land before. |
| #63 and #65 settings and access per product | Land before: they rewrite members, invites and spaces, which the port also rewrites. |
| #73 withdraw an approval | Land before if its Rules are approved soon; otherwise build on the new store. |
| #81 limits and bonus, create-spaces | Land before: both are built on PostgreSQL and wait only on Rule approvals and #71. Port them with the rest. |
| #85 waitlist | Either: shared Cloud-only tables, cheap to port. |
| #76–#84 without schema changes | Unaffected. |

Every new shared migration takes number 0016 and every space migration 0007 today, so whoever merges second renumbers.

## Data copy, check and way back

- **Copy:** Rulark refuses writes, the tool reads PostgreSQL and writes D1 and each space's object, keeping every id. Encrypted text is bound to its space, row and version, so it is copied as stored and the master key does not change. Sessions and agent tokens are copied, so nobody signs in again.
- **Check:** per table, the same row count and the same hash of the rows in a canonical form; every encrypted text opens in the new store; the Rule list and each Rule read the same over MCP before and after.
- **Read-only time:** expected under 10 minutes for 14 MB. The rehearsal measures it.
- **Way back:** Neon stays untouched until Beto accepts the migration. Before the first write on the new store, going back is redeploying the previous version. After it, the writes exist only on Cloudflare: the tool MUST also copy back to PostgreSQL, and the rehearsal covers that direction.
- **Release:** an update MUST NOT lose Rules or approvals. The same tool and check serve anyone who runs Rulark with data in PostgreSQL, hosted or local.

The Neon production database, its branches and the encryption key are not changed or removed without Beto's explicit word.
