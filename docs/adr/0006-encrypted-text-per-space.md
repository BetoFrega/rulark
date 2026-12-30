# ADR 0006: The text of a space is encrypted in the database with a key of that space

Status: accepted · Date: 2026-12-24 · Decided by: Beto Frega

## Context

[Slice 5](../slices/slice-5.md) puts the product decisions of teams that do not know the operator in the operator's database. Beto Frega wants the operator to be unable to read them, if possible, and the page that creates a space to say what is true without suggesting that the operator intends to read them.

Facts considered:
- The server needs the readable text to build the web pages, compare versions and answer agents over MCP, and the operator publishes the server's code.
- The value of a Worker secret cannot be read in Wrangler or the dashboard after it is set ([secrets](https://developers.cloudflare.com/workers/configuration/secrets/)). Code published to the Worker can read it.
- Rulark compares text in the database only to refuse a repeated sentence in an Area and to find the Rule an idempotency key already created (`refuseDuplicate` and `createRule` in `src/core/rules.ts`). Search and the comparison of versions already run outside it.
- Rule text is never logged ([OBSERVABILITY.md](../../OBSERVABILITY.md)).
- Decrypting 500 texts of 1,500 bytes with AES-GCM took about 20 ms of CPU on Node (2026-12-24). On Workers it is measured once text is encrypted ([ticket 11](../../.scratch/slice-5/issues/11-encrypt-text.md)).

## Decision

1. **The core encrypts the text that people write in a space** before storing it, and decrypts it after reading: sentences, examples, reasons, questions and answers, with AES-256-GCM from Web Crypto, which Workers and Node both have. Each text is bound to its space, its column and its version or Rule, so it does not open anywhere else. Someone who can write in the database can still swap two questions of one version, or two moves or releases of one Rule.
2. **Each space has its own key**, made the first time a server with the master key opens the space, before any text is encrypted, and stored only encrypted by a master key. The master key is a secret of the Worker and never enters the database, the repository or the logs.
3. **An idempotency key is stored as a hash keyed with the space's key**, because the database has to compare it and the caller can write anything in it.
4. **The operator keeps a copy of the master key** outside Cloudflare and Neon.
5. **Names, logins, emails, dates, numbers, statuses and pull request addresses stay readable**, because the database filters, orders or constrains them. Names include those of spaces, products and Areas.
6. **A Rulark on the person's own machine keeps its text readable.** That is the Node entry (`src/entry/node-main.ts`), which has no sign-in and answers only on localhost. Every hosted Rulark runs the Worker, which encrypts. Nothing encrypts the database of such a Rulark if it later moves to a hosted one.
7. **The database refuses every change to an approved, withdrawn or replaced version**, encrypted or not. While the text from before encryption was being encrypted, it accepted encrypted text in the place of readable text. That exception ended with the migration `0011_settled_versions`, which refuses to run in a Rulark with accounts while any text is readable.
8. **The master key can be replaced without closing a space** (README, "Replacing the master key"). For a while the Worker opens the key of a space with the new or the former master key, and it moves every one to the new key itself, so that the operator never handles the database.

## Alternatives considered

- Only a better notice: nothing to build, but anyone who opens the database reads everything.
- A key available only during a request, tied to each person's session or agent token: the database and the secrets together would not be enough. GitHub sign-in gives no stable secret to derive it from, so people would need an extra password, invites would have to carry the key, and a space whose members lose every access would be lost.
- End-to-end encryption: the server would never see the text. Agents would need a program installed on the person's machine, since the remote MCP server could only return encrypted text, and the operator would still serve the page that decrypts.

## Consequences

- A leaked database or backup does not show the text. Someone with the database and the master key can read it, and so can an operator who publishes code for that. The notice says so.
- Losing the master key and its copy loses the text of every space.
- A team that cannot accept an operator with access runs its own Rulark.
- The database can no longer check that a sentence is not blank or find a repeated one. The core does both, under the lock of the Area that it already takes.
- Text stored before this change stays readable in the database's history until Neon discards it.
