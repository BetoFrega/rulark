# Migration: all of Rulark on Cloudflare

Status: slices 2 and 3 of 5 under way. Beto Frega decided on 2026-12-30 to run Rulark only on Cloudflare, with Durable Objects and D1 ([ADR 0010](../adr/0010-only-cloudflare.md)).

**Benefit:** one provider, no monthly compute quota that stops every space, and a database per space that grows without a bigger server. This holds on Workers Paid, which Rulark Cloud uses; on Workers Free, D1 refuses queries after a daily limit until midnight UTC.
**Baseline:** 39 CU-hours from 12-12 to 12-29 on Neon Free, about 69 of the 100 a month.

## Target

- One SQLite Durable Object per space: its products, Rules, versions, questions, moves, Deltas, evidence, members, roles and invites. The core's work on a space runs inside it. The object offers the actions of a space (`src/core/space-actions.ts`), each in one transaction; pages and MCP run in the Worker and ask for an action as data (Beto Frega, 2026-12-31). Running whole requests in the object would leave MCP a second way in, because one agent request can reach several spaces.
- One D1 database for what is shared: people, sign-in, agent tokens, which space has each member, product prefix, repository and invite token, and when each person made invites, because the daily invite limit counts across spaces.
- Sign-in, sessions and agent tokens are checked in D1 on every request, so ending a session or revoking an agent takes effect at once.
- The Worker runs near the person, and each crossing from Brazil costs 120 to 150 ms, so a page crosses once: the Worker asks one object, the one of the space the person saw last, which reads the session, the person and their spaces in D1 and asks the space that the page shows (Beto Frega, 2026-12-31, after [the page times](#page-time-measured-on-2026-12-31)). `src/web/first-ask.ts` says what a page asks first; anything else it asks is one more crossing. A form and the call of an agent make two: the first reads who asks, and the second does it in the space. What was read ahead is dropped once the request reaches a space, because it may have changed.
- A hosted Rulark is the same Workers, Durable Objects and D1. The Node entries, the Docker image, Kubernetes and PostgreSQL go away.
- Rulark on one's own machine runs in Wrangler's local runtime, with no Cloudflare account, on port 8787. The person signs in with a one-time link that it prints in the terminal, and agents ask for authorization as on a hosted Rulark.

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

## Page time, measured on 2026-12-31

A throwaway copy of Rulark on D1 with about 300 invented Rules in one product, asked by a Worker in São Paulo (GRU). D1 was served from ORD. Times are from the request to the last byte of a page of about 340 KB.

| Page | Median | 90th percentile |
| --- | --- | --- |
| A Rule, Worker placed in `aws:us-east-1` (63 requests) | 1,183 ms | 1,598 ms |
| The list, same Worker | 1,069 ms | 1,341 ms |
| A Rule, Worker in São Paulo and one call to the space's object (42 requests) | 322 ms | 669 ms |
| The list, same Worker | 301 ms | 615 ms |

In the second arrangement the object read the session, the space and the person's spaces in one D1 batch (about 40 ms), ran the action and returned the data; the Worker drew the page. It was a prototype: it did not renew sessions or read preferences.

For comparison, production on PostgreSQL answers a Rule in 329 ms (median) and 424 ms (90th percentile), measured in the Worker with its real Rules, without the way to the browser.

In the first arrangement the Worker runs about 600 ms: each D1 query takes about 40 ms and they run one after another. The rest is the way to the placed Worker and the page coming back. A page without data already takes 362 ms there, against 30 ms for a Worker in São Paulo.

## Constraints found

- Neither D1 nor Durable Objects run in South America.
- Drizzle's `transaction()` on a Durable Object keeps the writes of an async operation that throws. `ctx.storage.transaction()` undoes them. `test/durable-object/transactions.do-test.ts` proves both. The core MUST use the second.
- A statement binds at most 100 values, on D1 and on a Durable Object. A list of ids goes as one value, through `among` in `#store`.
- D1 has no interactive transaction. A rule about one space that reads, decides and writes ("a space keeps an administrator") MUST run in the space's object. A rule about one person across spaces (the daily invite limit) MUST be one D1 batch that checks and writes.
- What is one transaction today across the shared schema and a space (create a space, reserve a prefix, claim a repository, accept an invite, remove or leave a member) becomes two steps. Each needs an order that leaves no half state on failure.

## Slices

A push to `main` deploys Rulark Cloud. Until the switch, the new store has its own Worker entry and Wrangler configuration, which that deploy does not publish, and production keeps running on PostgreSQL with the same bindings.

1. `atomically` in `src/db/client.ts` is the core's one interface for transactions, still on PostgreSQL. Gate: lint refuses any other `.transaction(` in `src`.
2. SQLite schema and the space's object. The tables of a space, its members' roles and invites included, exist (`src/db/space-sqlite-schema.ts`); a test fails when a PostgreSQL one gains a table, column, index, check or foreign key that they lack. It does not compare triggers. The core runs on both stores for products, Rules, Deltas, evidence, members, invites, blocking, agents and asking or cancelling a space's deletion: `#space-tables`, `#members`, `#shared-tables` and `#store` in `package.json` name the PostgreSQL tables and queries, and the `space-core` test project swaps in the SQLite ones. The object (`src/space-object.ts`) answers the requests of `src/core/reach.ts`, reads the person's roles in its own tables on every request, and sends each refusal back as data, because a call to an object loses the class of an error. `src/d1-spaces.ts` finds the space in D1 and calls it, creates spaces and saves the evidence of a CI; its tests run through real calls. The object drops a directory entry of someone who is not in it. It saves its own rows first and claims prefixes and repositories in D1 last, so a refused claim undoes what was saved. A repository that another space only typed leaves D1 after that space's object dropped it, so a run that stops halfway is finished by the next one. What a person takes with them reads each space through its object. The daily run asks the object of each due space to erase it, and the objects of the spaces with old invites to erase them; the rows of `invite_tokens` say which those are, so that run deletes them, besides the erasure of a space or a person. Deleting an account (`src/d1-accounts.ts`) asks each space's object to forget the person, and the objects of the spaces in `invite_tokens` to forget their addresses; the person and the link leave D1 last, so a run that stops halfway is finished with the same link. Two costs of having no transaction across objects: when the other administrator of a space leaves between the check and that space's turn, the deletion is refused after the person already left the spaces before it, and each deletion calls every space with an invite of the last 8 days. Before the switch, decide what the person reads in the first case; revisit the second past 1,000 such spaces. What Rulark Cloud keeps about the person outside their spaces goes in the D1 batch that deletes them. Gate: the suite passes on the Workers runtime, including the rollback and the approved-version trigger.
3. D1 for the shared data, the Worker near the person, and a local entry. The tables of D1 exist (`src/db/shared-sqlite-schema.ts`, `drizzle/d1`), under the same drift test. The Worker on them is `src/entry/d1-worker.ts` with `wrangler.d1.jsonc`; the `d1-worker` test project signs a person in, creates a space and connects an agent through it, and runs its daily erasure. `npm run build:worker` builds it, and no command publishes it. `npm run local` runs the local entry, `src/entry/local-worker.ts`: `scripts/local.ts` prints a link that signs the person in once (`src/link-sign-in.ts`), and answers only requests addressed to this machine (`src/entry/node-local-front.ts`). It sends no email, so what needs a confirmed address, such as deleting an account, does not work there. Rulark Cloud on D1 is `src/cloud/d1-worker.ts`, under `env.cloud` of the same file; the `d1-cloud` test project runs it. `#cloud-tables` names its tables. A page reads whether the waitlist let the person in, and the address that Rulark Cloud confirmed, in the same crossing as the session. `npm run block:d1` is the operator's blocking command there, and `npm run delete-space:d1` erases a space at once: it calls the `Operator` entrypoint of the published Worker, which has no address, through a [remote binding](https://developers.cloudflare.com/workers/local-development/). Run it against the deployed preview before the switch, since no test reaches a published Worker. What production gains in `src/cloud` before the switch MUST run there too. At the switch, `env.cloud` takes from `wrangler.jsonc` the name of the Worker, which keeps its secrets and the former URL, `workers_dev`, the routes and the values. The waitlist page takes three crossings, one after the other, the email page up to four, the operator's page two, and letting people in three more for each; they are opened rarely, so they stay that way. If production gains a Durable Object before the switch, `wrangler.d1.jsonc` MUST carry its class, binding and migration tag. Gate: the Rule list measured end to end on a deployed preview, from GRU.
4. Copy and check tool, rehearsed on a Neon branch copy (results below). `src/cloud/copy-worker.ts` is the Worker that moves Rulark Cloud, under `env.copy` of `wrangler.d1.jsonc`: published in the place of the Worker of Rulark Cloud, it answers 503 to everyone, and `npm run move:d1 -- copy` makes it copy PostgreSQL, compare every row with a new read and open every text. Each store is written in one transaction, so the same command goes on after a failure; `reset` empties D1 and the objects for another copy, unless somebody already wrote in them. At the switch, `env.copy` takes the name, `workers_dev` and routes of production like `env.cloud`, and `npm run build:worker` fails when the two differ. A request that the former Worker was still answering can write after the copy, because publishing does not wait for it ([deployments](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/)): before publishing `env.cloud`, the operator MUST wait 5 minutes, run `check` and see no difference. A test moves an encrypted Rulark between local databases and reads its Rules through the app. `back` is the way back, described below. The comparison over MCP, and the same for a hosted Rulark that is not Rulark Cloud, do not exist. Gate: see below.
5. Switch, only on Beto's word. After acceptance, remove PostgreSQL, the Node entries and the Docker image.

## What promises Node, Docker, Kubernetes or PostgreSQL

Rules, each needing a new version or a decision before the switch:

| Rule | What changes |
| --- | --- |
| [RULARK-050](https://rulark.frega.dev/rules/RULARK-050) (approved) | Its example notice names Neon. "Run your own Rulark" now needs a Cloudflare account. |
| [CLOUD-002](https://rulark.frega.dev/rules/CLOUD-002) (pending, in refinement) | Same notice, moving to the terms of service. |
| [RULARK-058](https://rulark.frega.dev/rules/RULARK-058) (approved) | Point-in-time recovery of a Durable Object keeps 30 days, so the operator could recover a deleted space for that long. Either the Rule says so or only the terms do. |

[RULARK-198](https://rulark.frega.dev/rules/RULARK-198) (pending) keeps its text: it already requires that moving to another database keeps every Rule. RULARK-073 holds as written.

Decision records, replaced by ADR 0010: 0001 (Node server, PostgreSQL), 0002 decision 6 and its Node entries, 0003 (PostgreSQL, Hyperdrive), 0005 (schema per space, roles, row-level security). 0006 point 6 and 0008 name the Node entries and need amending.

Documents and code, changed by the slice that makes each one true: README (requirements, local run, hosted setup, deploying Rulark Cloud, master key, first member in SQL), CONTEXT.md (hosted Rulark), OBSERVABILITY.md (where it runs), AGENTS.md (tests on Node), ADR 0004 (a local Rulark serves no evidence route), the Hyperdrive settings of both Wrangler files, `scripts/check-bundles.ts`, `scripts/migrate*.ts`, `eslint.config.js`, `npm start`, `dev` and `db:*`, the home page's "run it on your machine" section, `npm run local`, `Dockerfile`, `docker-compose.yml`, the Docker build in CI, the Node run of the test suite, and `deploy`/`deploy:hosted`. The `*.node-test.ts` files include the accessibility gate (`test/web-a11y.node-test.ts`), which starts the Node entry: slice 3 MUST move them to the local entry before the Node entries go.

## Work in flight

No open pull request blocks a slice that only adds files. Whatever production has at the switch, the new store and the copy tool carry. Converting the core's queries to SQLite touches what every change to the core touches, so it needs a short stop on changes to the core and the schema. The public Rule pages of Rulark Cloud are built after the switch.

## Data copy, check and way back

- **Copy:** Rulark answers nobody, reads included, because the Worker that copies stands in for it; the tool reads PostgreSQL and writes D1 and each space's object, keeping every id. Encrypted text is bound to its space, row and version, so it is copied as stored and the master key does not change. Sessions and agent tokens are copied, so nobody signs in again.
- **Check:** per table, the same row count and the same rows in a canonical form, times to the millisecond, and the same next id; every encrypted text opens in the new store; the Rule list and each Rule read the same over MCP before and after.
- **Time away:** copying and comparing a copy of production, 2,859 rows in one space of 602 Rules, took 47 s, and each later comparison 20 to 25 s. These times leave out opening the Rules, which needs the master key of production and which the switch also does. With that, the 5 minutes of waiting, a publish and the last `check`, expect more than 7 minutes; 10 is an estimate.
- **Memory:** the object of that space reached 87 MB of its 128 MB in the minute of a copy and a comparison, with no run stopped for memory. That run did not open the Rules. On a developer machine, the copy and two comparisons of an invented space of 902 encrypted Rules (8.1 MB in PostgreSQL; the real one has 4.9 MB) opened every Rule with the JavaScript heap limited to 100 MB, the test runner included, which alone needs more than 80 MB (`MINIFLARE_WORKERD_V8_FLAGS=--max-old-space-size=100`). So 87 MB is probably memory not yet collected, and not what the copy needs. Memory outside that heap, such as network buffers, was not limited. When the largest space passes 8 MB, measure again before the switch.
- **Way back:** Neon stays untouched until Beto accepts the migration. Going back is a new deploy of the PostgreSQL code that still exports the Durable Object class, because Cloudflare refuses a rollback across a change of classes. After the first write on the new store, the writes exist only on Cloudflare: `npm run move:d1 -- back` copies everything to a new database first, and leaves the production one as it was. The operator makes an empty database on a new Neon branch, runs `npm run db:migrate` on it, publishes `env.copy` with its Hyperdrive leading there, and runs `back`. It writes in one transaction, refuses a database in use, and compares every row afterwards. Three things change: invites get other ids, because each space numbers its own; the directory of members and invites in D1 stays out, because PostgreSQL gets both from the objects; and U+FFFD takes the place of what PostgreSQL does not store in a text, the character U+0000 and half of a UTF-16 pair. The operator then waits 5 minutes and runs `check-back`. Each space takes about 190 locks of that transaction: with the default limits of PostgreSQL, 60 spaces passed and 150 failed without writing anything, so compare `max_locks_per_transaction` and `max_connections` of Neon (64 and 112 on 2027-01-01, with 1 space) with the number of spaces. Pointing Rulark at that database needs Beto's word.
- **Rehearsal of 2027-01-01,** on a Neon branch copy, with a Worker and a D1 that had no public address, all deleted afterwards: `copy`, `check`, `back` and `check-back` found every row equal, and a row written in D1 after the copy reached the new PostgreSQL database. `reset` emptied an untouched copy and refused the one with that row. `delete-space:d1` refused a wrong name and deleted the space with the right one. Without the master key of production, no text was opened: the `copy` of the switch is the first to open them, before anyone uses the new store. On the same Worker, with 300 invented Rules, the median of 25 requests was 155 ms for the Rule list, 156 ms for a Rule and 155 ms for `get_rule`, measured from a Cloudflare build machine and not from Brazil.
- **Release:** an update MUST NOT lose Rules or approvals. The same tool and check serve anyone who runs Rulark with data in PostgreSQL, hosted or local.

The Neon production database, its branches and the encryption key are not changed or removed without Beto's explicit word.
