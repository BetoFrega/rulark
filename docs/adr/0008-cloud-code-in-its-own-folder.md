# ADR 0008: Code that only Rulark Cloud runs lives in src/cloud, and a hosted Rulark is built without it

Status: accepted · Date: 2026-12-25 · Decided by: Beto Frega

## Context

Rulark Cloud is the maintainer's own instance at https://rulark.frega.dev, and there is only one. A hosted Rulark is an instance that a user runs. Some behavior belongs to Rulark Cloud alone: the public home page, the notice about who keeps the data, the limits of a free space, referrals and billing. Beto Frega wants that code apart from the rest, and an architecture of plugins.

Facts considered:
- `src/entry/worker.ts` composes the application for Workers and passes its configuration into `createApp`, so another entry can compose it with more pieces.
- One Wrangler configuration served both kinds of instance and held the domain, account and database of Rulark Cloud.
- In a trial, moving the home page to `src/cloud` needed no change in the core.
- The list of files that the bundler writes with `--metafile` has static and dynamic imports.

## Decision

1. Code that only Rulark Cloud runs is in `src/cloud`, in this public repository and under the same license.
2. Rulark Cloud has its own Worker entry, `src/cloud/worker.ts`, and its own Wrangler configuration, `wrangler.jsonc`. The entry wraps the hosted one and adds its pieces when it is built. `wrangler.hosted.jsonc` is the configuration of a hosted Rulark, without the maintainer's values.
3. Dependencies point one way: `src/cloud` imports from the rest of `src`, never the opposite. Where the core needs something that differs by instance, such as the limit of a space, the entry passes it in. That extension point is added with the first code that needs it: `src/extension.ts` lets an entry add pages and let accounts in. The tables of Rulark Cloud are in the shared migrations, so a hosted Rulark has them, empty.
4. `npm run build:worker`, which CI runs, builds these Workers and those of ADR 0010 (`wrangler.d1.jsonc`, whose `env.cloud` is Rulark Cloud), and fails when one other than Rulark Cloud's contains a file of `src/cloud`, or when `wrangler.jsonc` lacks a variable of `wrangler.hosted.jsonc` or differs from it in one of these: compatibility date and flags, observability, the names and limits of the rate limits, the Hyperdrive bindings, and the Durable Object bindings and migrations. `wrangler.d1.jsonc`, in each of its environments, also keeps those Durable Objects, and it lists their migrations before its own. ESLint refuses an import of `src/cloud` from the rest of `src`, which covers the Node entries, and the Node image leaves the folder out.

## Alternatives considered

- A private repository for the code of Rulark Cloud: it hides that code, but each change that crosses the two needs two pull requests and a published version of the core.
- Plugins that third parties write and an instance loads while it runs: it needs a stable public interface and isolation for code nobody here reviewed, and no one has asked to write one.
- Settings that turn the Cloud behavior on: it is the smallest change, but every hosted Rulark would ship that code, and one wrong setting would show it.

## Consequences

- `npm run deploy` publishes Rulark Cloud, because Workers Builds runs that command. A user publishes with `npm run deploy:hosted`.
- `npm run deploy` takes Rulark Cloud from `env.cloud` of `wrangler.d1.jsonc`. `wrangler.jsonc`, the file that Wrangler reads by default, is its former Worker on PostgreSQL, kept as the way back. Workers Builds gives every deploy the name of the Worker it is connected to, whatever the file says, so its deploy command is `npm run deploy` and not `npx wrangler deploy`. A command without `--config` never puts the settings of a hosted Rulark on the maintainer's Worker, and it cannot publish a user's own, whose account lacks that domain and database.
- The tests run with `wrangler.hosted.jsonc`. The comparison in decision 4 keeps the settings it names equal in Rulark Cloud. A new kind of runtime setting has to be added to it.
- The two configurations name different Workers, so publishing a hosted Rulark from the maintainer's account does not replace Rulark Cloud.
- The code of Rulark Cloud is public: a user can read it and, under the AGPL, run it.
- An integration that a user may want, such as an issue tracker, is not Cloud code. It can be composed by an entry in the same way, outside `src/cloud`.

## Prediction

The home page and the limit of a free space ship from `src/cloud` without an import of it elsewhere. Reopen if code of Rulark Cloud has to be private, or if someone outside this repository needs to write a plugin.
