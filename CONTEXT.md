# Terms defined in this repository

The product vocabulary, such as Rule, Area and Delta, is listed in [docs/agents/domain.md](docs/agents/domain.md). This file defines the terms that need a fact of the code.

**Rulark Cloud**: Rulark's own instance, run by its maintainer at https://rulark.frega.dev. There is only one. In the code, it is the Worker of [src/cloud](src/cloud/worker.ts), the only one that contains that folder ([ADR 0008](docs/adr/0008-cloud-code-in-its-own-folder.md)).

**Hosted Rulark**: an instance that a user runs, which is every Rulark other than Rulark Cloud. On the user's own Cloudflare account (the Workers entry), it requires sign-in. On the user's own machine (the Node entries), it does not, and answers only on that machine.

For what holds on both, say what they share, such as "a Rulark that requires sign-in".
