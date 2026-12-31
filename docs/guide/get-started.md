# Get started

Run Rulark on your machine, and take one Rule from your agent to your approval. A local Rulark has no sign-in and answers only on your machine.

You need Node 22, PostgreSQL 16 (or Docker) and Claude Code or Codex.

## 1. Start Rulark

In a clone of [the repository](https://github.com/BetoFrega/rulark):

```sh
docker compose up -d            # PostgreSQL on 127.0.0.1:5432
npm install
export DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/rulark
npm run db:migrate
npm start                       # http://127.0.0.1:8787, MCP at /mcp
```

## 2. Connect your agent

```sh
claude mcp add --transport http rulark http://127.0.0.1:8787/mcp
```

or

```sh
codex mcp add rulark --url http://127.0.0.1:8787/mcp
```

To connect to a Rulark that requires sign-in instead, use its address followed by `/mcp`. Your agent then has you sign in and tick the spaces it may reach. On [Rulark Cloud](https://rulark.frega.dev), new accounts join through its [waitlist](https://rulark.frega.dev/waitlist), and a space takes at most 3 members.

## 3. Write a Rule

Ask your agent:

> Register the product Shop with the prefix SHOP. Then store this as a Rule in the Area Refunds: a refund reaches the customer's card within 5 days.

The prefix starts the ids of the product's Rules, and cannot change once the product has a Rule. The agent answers with the new Rule, SHOP-001, and its link.

## 4. Approve it

Open the link. Read the sentence, the examples and the reason, then press **Approve SHOP-001 v1**. From now on, agents that read SHOP-001 get this version.

## Next

- [Set up your repository](how-to/set-up-your-repository.md), so that any agent working there uses the Rules.
- [Write and approve Rules](how-to/write-and-approve-rules.md).
