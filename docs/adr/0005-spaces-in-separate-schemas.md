# ADR 0005: Each space has its own schema in one PostgreSQL database

Status: accepted · Date: 2026-12-24 · Decided by: Beto Frega · Changed the same day: one role for every space, instead of one per space

## Context

[Slice 5](../slices/slice-5.md) opens Rulark to teams that do not know each other. [ADR 0002](0002-architecture-slice-1.md), decision 3, left workspaces for this moment. The product calls them spaces.

Facts considered:
- One person can be in several spaces, so people, sessions and membership cannot belong to a single space.
- After slice 4, the address of a Rule names its product and not its space, and the CI names only its repository ([ADR 0004](0004-status-evidence-from-ci.md)). Both need a lookup outside the spaces.
- In a local test on PostgreSQL 16 (2026-12-24), two schemas created from today's migrations, without the sign-in tables, lived in one database. The role of one could not read the other, and a query that chose no space was refused.
- Hyperdrive accepts `SET` inside a transaction and resets the connection afterwards ([how Hyperdrive works](https://developers.cloudflare.com/hyperdrive/concepts/how-hyperdrive-works/)). Rulark tested it on its deployed database on 2026-12-24 ([#44](https://github.com/BetoFrega/rulark/pull/44)).
- Neon allows [500 roles per branch](https://neon.com/docs/manage/roles), so a role per space would stop the 500th team. An empty space takes about 420 KB, measured in the same local PostgreSQL.

## Decision

1. **One database, one schema per space, and one database role that every space shares.** A row-level policy on each table of a space shows its rows only while the transaction names that space. The space's schema holds its products, Rules, versions, questions, moves, Deltas and evidence.
2. **A shared schema** holds people, sessions, agent authorizations, spaces, members, roles, invites, and the space of each product prefix and connected repository.
3. **Each operation** checks the person in the shared schema, then opens a transaction with the shared role, and the schema and the name of one space.
4. **Creating and erasing a space** go through two database functions: one only creates spaces, and the other erases only a space whose deletion is due or confirmed. The role the Worker uses cannot create or drop schemas and roles otherwise.
5. **No foreign key** crosses between the shared schema and a space, and one module knows where each space is, so a space can move to its own database later.

## Alternatives considered

- Shared tables with row-level security: a single set of migrations, but exporting, erasing or moving a space goes table by table, and the data of all teams is mixed.
- One database role per space: PostgreSQL itself refuses the other spaces, with no setting to trust, but Neon's limit of roles becomes the limit of spaces.
- One database project per space: it separates quota and backups too, but a new space would need a deploy or database credentials kept by Rulark, and sign-in would still depend on one central database.

## Consequences

- Inside a transaction of a space, a query on another one finds no row and changes none, and an insert is refused. One exception: a CI run that proves a repository removes, through a database function, the connections that other spaces only typed (RULARK-143). A query outside any space finds no such table. PostgreSQL does not protect against code that opens the wrong space, or against a leaked credential of the Worker, which reaches every space.
- A prefix is unique in the whole Rulark, so a person who tries one that another space has learns that it is taken, and not by whom.
- It does not separate the products inside a space. The core does that, and a fitness function checks every route and tool.
- Migrations run once on the shared schema and once per space on each deploy. Those of a space are in `drizzle/space`, and each deploy also stores them in the database, so creating a space needs no deploy.
- Every space shares the quota, the outages and the backups of one database. On Neon Free, the end of the monthly quota stops all of them.
- Erasing a space is dropping its schema, and deleting its rows from the shared schema, except the prefixes of its products, which stay reserved.
