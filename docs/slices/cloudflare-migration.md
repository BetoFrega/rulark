# Migration: all of Rulark on Cloudflare

Status: plan, not started. Beto Frega decided on 2026-12-30 to move off Neon to Durable Objects and D1. The choices marked **open** are his and not yet made.

**Benefit:** one provider, no monthly compute quota that stops every space, and a database per space that grows without a bigger server.
**Baseline:** 39 CU-hours from 12-12 to 12-29 on Neon Free, about 69 of the 100 a month.

## Target

- One SQLite Durable Object per space: its products, Rules, versions, questions, moves, Deltas, evidence, members, roles and invites. The core's work on a space runs inside it.
- One D1 database for what is shared: people, sign-in, agent tokens, and which space has each member, product prefix and repository.
- A request reaches the database side once. Each further round trip from Brazil costs 120 to 150 ms.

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

## Open choices

1. **How a request is served.** (a, recommended) One call: the person's spaces and login travel in a signed cookie or the agent's token, and the space checks membership and roles live. About 200 ms for a list of 500 Rules; ending a session or revoking an agent takes effect only when the cookie or token expires. (b) Sign-in checked in D1 on every request, Worker placed next to the database: about 450 ms, no delay in revoking. (c) Keep Neon.
2. **Rulark hosted outside Cloudflare** (ADR 0002). Recommended: a hosted Rulark is Workers, Durable Objects and D1; the Node entry keeps running, without sign-in, on SQLite through libSQL with the same schema, so the Docker image and a single-replica Kubernetes deployment stay. PostgreSQL support ends. Keeping both stores would double every schema change. A rollback of an async libSQL transaction was tried; nothing else was.

## Slices

1. One interface for the core's transaction and queries, still on PostgreSQL. Gate: no `db.transaction` outside it.
2. SQLite schema and the space's object; Node on libSQL. Gate: the suite passes on both runtimes, including the rollback and the approved-version trigger.
3. D1 for the shared data and the one-call request path. Gate: choice 1 measured end to end on a deployed preview, from GRU, on the Rule list.
4. Copy and check tool, rehearsed on a Neon branch copy. Gate: see below.
5. Switch, only on Beto's word. After acceptance, remove PostgreSQL.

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
- **Release:** an update of a hosted Rulark MUST NOT lose Rules or approvals. The same tool and check serve a hosted Rulark that has data in PostgreSQL.

The Neon production database, its branches and the encryption key are not changed or removed without Beto's explicit word.
