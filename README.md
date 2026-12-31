# Rulark

Rulark stores your product's rules and shows, for each one, whether it is in a ticket, in the code, in production, and tested.

Status: **alpha**. No version has been released yet, and how Rulark works can still change. Agents write Rules through MCP, and a person approves them in the web app ([slice 1](docs/slices/slice-1.md)). Agents then list the approved changes nobody is building, called Deltas, and take one; people and agents question versions, and set Rules nobody will build aside in an icebox or an archive ([slice 2](docs/slices/slice-2.md)). Each Rule shows whether it is Merged, Deployed and Tested, from what the CI of its product's repository sends ([slice 3](docs/slices/slice-3.md), [slice 6](docs/slices/slice-6.md)). It runs locally for one person, or on Cloudflare Workers with GitHub sign-in.

## Run it locally

Requirements: Node 22 and PostgreSQL 16 (or Docker).

```sh
docker compose up -d            # PostgreSQL on 127.0.0.1:5432
npm install
export DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/rulark
npm run db:migrate
npm start                        # http://127.0.0.1:8787, MCP at /mcp
```

Connect Claude Code:

```sh
claude mcp add --transport http rulark http://127.0.0.1:8787/mcp
```

Or Codex:

```sh
codex mcp add rulark --url http://127.0.0.1:8787/mcp
```

The server listens on 127.0.0.1 only, because the Node entries have no login.

## Products

One Rulark holds the Rules of several products. Register each one in **Settings** or through an agent, with a name and a prefix. The prefix starts the ids of its Rules, as in `SHOP-001`, and cannot change once the product has a Rule.

## Sign-in on the Workers entry

Rulark's own Rulark runs on Cloudflare Workers ([ADR 0003](docs/adr/0003-hosted-rulark-for-rulark.md)). On Workers, every page and the MCP endpoint need a GitHub account on an allowlist, except what only Rulark Cloud ([terms](CONTEXT.md)) has: the [home page](src/cloud/home-page.tsx) it shows at `/` to a person who is not signed in, the waitlist at `/waitlist`, and the pages at `/email` where a person confirms an address. It also lets in the accounts its operator let in from the waitlist, at `/operator`. A person waiting can leave and have their data erased, and a daily cron trigger erases who never confirmed an address within 30 days. The Node entries above have no login. People sign in with GitHub at `/sign-in`. MCP clients such as Claude Code and Codex find the authorization server from the 401 that `/mcp` answers, register themselves, and get a token after the person signs in and allows them on Rulark's consent page, ticking the spaces the client may reach. `/agents` lists the authorized clients and cancels one. A client authorized before spaces were ticked is refused and asks to be authorized again.

### Run your own Rulark

A team runs its own Rulark, with GitHub sign-in, on its own Cloudflare account and PostgreSQL database. Then nobody outside the team operates it. First set `name` in `wrangler.hosted.jsonc` to one that no Worker of the account has: setting a secret or publishing changes the Worker of that name. Then fill in `vars` and the Hyperdrive id there, set the secrets below, and run `npm run deploy:hosted` with `DATABASE_URL` set to a direct connection string of your PostgreSQL. It applies pending migrations, then publishes the Worker. Turn the query caching of that Hyperdrive configuration off (ADR 0003).

The Worker reads its sign-in settings from its environment ([src/entry/worker.ts](src/entry/worker.ts)):

| Name | Kind | Value |
| --- | --- | --- |
| `BETTER_AUTH_URL` | variable | Public URL of the Worker, such as `https://rulark.example.com` |
| `FORMER_URL` | variable, optional | A public URL the Worker had before. Its pages redirect to `BETTER_AUTH_URL`; agents and CI runs connected there keep working. The GitHub OAuth App needs its callback URL too |
| `ALLOWED_GITHUB_IDS` | variable | Comma-separated numeric ids of the GitHub accounts that may sign in; `https://api.github.com/users/<login>` shows an account's `id` |
| `GITHUB_CLIENT_ID` | variable | Client ID of the GitHub OAuth App, whose callback URL is `<BETTER_AUTH_URL>/api/auth/callback/github` |
| `GITHUB_CLIENT_SECRET` | secret | Client secret of that GitHub OAuth App |
| `BETTER_AUTH_SECRET` | secret | A random value of at least 32 characters, such as the output of `openssl rand -base64 32` |
| `EMAIL_FROM` | variable, optional | The address that sends the invites ([below](#sending-invites-by-email)) |
| `RULARK_MASTER_KEY` | secret | The master key, at least 32 characters. It encrypts the key of each space, and so the text that people write ([below](#the-master-key)) |

An account that signs in for the first time is in no space. It creates its own, or someone who administers a space invites it in **Settings**, under **Members and invites**, with a link that works once, for 7 days. The account also has to be on the allowlist. The first space of a new Rulark has no member, so to use it the maintainer adds the first person in the database, with every role. The **Members and invites** page shows `<your login>` as who gave them:

```sql
WITH person AS (SELECT id FROM users WHERE github_login = '<login>'),
  member AS (INSERT INTO space_members (space_id, user_id) SELECT 1, id FROM person ON CONFLICT DO NOTHING)
INSERT INTO space_roles (space_id, user_id, role, given_by)
  SELECT 1, id, unnest(ARRAY['writes', 'approves', 'builds', 'administers']), '<your login>' FROM person ON CONFLICT DO NOTHING;
```

It answers `INSERT 0 4` for a person it added. `INSERT 0 0` means that no account has this login, or that the person already has every role.

Set a secret with `npx wrangler secret put <name>` (for your own Rulark, add `--config wrangler.hosted.jsonc`, here and below) or in the Worker's **Settings > Variables and Secrets**. While one that is not optional is missing, the Worker answers every request with an error. The routes anyone can call (`/.well-known/*`, `/api/auth/*`, `POST /sign-in/github`, `/join`, `POST /status-evidence`) allow 30 requests a minute per IP (per /64 for IPv6) in each Cloudflare location (`ratelimits` in the Wrangler configuration).

### Blocking a person or a space

Against abuse, block a person by their GitHub login, or a space by the prefix of one of its products (or its id, for a space with no product). It holds from the next request, needs no deploy and deletes nothing. A blocked space also refuses the evidence its repositories send, and a scheduled deletion of it waits until you unblock it.

```sh
export DATABASE_URL='<connection string of the database>'
npm run block -- person <login>
npm run block -- space <prefix or id>
npm run unblock -- person <login>
npm run unblock -- space <prefix or id>
```

### The master key

The master key encrypts the text of each space in the database ([ADR 0006](docs/adr/0006-encrypted-text-per-space.md)). Whoever loses the master key loses every sentence, example, reason, question and answer.

- **Create it** without showing it, and keep the copy before you use it. With 1Password: `op item create --category password --title "Rulark master key" --generate-password=64,letters,digits > /dev/null`, then `op read "op://<vault>/Rulark master key/password" | npx wrangler secret put RULARK_MASTER_KEY` (with `--config wrangler.hosted.jsonc` for your own Rulark).
- **Restore** by setting `RULARK_MASTER_KEY` to the kept copy again, also for a restored database backup. With another key, Rulark answers with an error and its log says that the key does not open the space.

#### Replacing the master key

Every space stays open meanwhile, and the text is not encrypted again. Create the new key as above, as a second item such as `Rulark master key 2`, so that you keep both. For your own Rulark, first deploy a version that has these steps (`npm run deploy:hosted`): older code ignores the two other secrets. Then change one secret at a time, in this order, each with `op read "op://<vault>/<item>/password" | npx wrangler secret put <name>` (with `--config wrangler.hosted.jsonc` for your own Rulark), and wait until the new version is live:

1. `RULARK_MASTER_KEY_NEXT`: the new key.
2. `RULARK_MASTER_KEY_FORMER`: the current key.
3. `RULARK_MASTER_KEY`: the new key. From now on, after a request, Rulark stores the key of every space under the new master key and logs `master_key.moved` with `left`, the number of spaces still to move. Before this step, check with `npx wrangler secret list` that the two other secrets are there. If pages fail or no `master_key.moved` is logged afterwards, one of the three secrets is wrong and nothing is lost: set `RULARK_MASTER_KEY_FORMER` from the current item again, then `RULARK_MASTER_KEY_NEXT` and `RULARK_MASTER_KEY` from the new one.
4. Only when the latest `master_key.moved`, a few minutes after step 3, has `left` 0 and there is no `master_key.move_failed`, delete `RULARK_MASTER_KEY_FORMER` and then `RULARK_MASTER_KEY_NEXT` (`npx wrangler secret delete`).

Keep the former key: a database backup from before step 3 opens with it, as `RULARK_MASTER_KEY`. A backup taken later, while the keys moved, needs the new key as `RULARK_MASTER_KEY` and `RULARK_MASTER_KEY_NEXT`, and the former one as `RULARK_MASTER_KEY_FORMER`, followed by step 4.

### Sending invites by email

Without this, an administrator copies the link of each invite and sends it. To have Rulark email it, with [Cloudflare Email Service](https://developers.cloudflare.com/email-service/):

1. Set up a [sending domain](https://developers.cloudflare.com/email-service/configuration/domains/). On the Workers Free plan it sends only to the verified addresses of your account; Workers Paid sends to any address.
2. In `wrangler.hosted.jsonc`, add the binding, with your address: `"send_email": [{ "name": "EMAIL", "allowed_sender_addresses": ["no-reply@rulark.example.com"] }]`.
3. Set the variable `EMAIL_FROM` in the same file to that address, and deploy.

When an email cannot be sent, the page shows the link to copy, and the log has `invite.email_failed` with the [error code](https://developers.cloudflare.com/email-service/api/send-emails/workers-api/#error-codes).

### Deleting a space

On a Rulark that sends email, who administers a space deletes it on its Settings, Space page. The space is frozen for 7 days, and a [cron trigger](https://developers.cloudflare.com/workers/configuration/cron-triggers/) of the Worker erases it once a day after that (`triggers` in the Wrangler configuration).

Without email, or to delete a space yourself, run `DATABASE_URL=<direct connection string> npm run delete-space -- <id> "<name>"`. It erases the space at once, and nothing brings it back. The id and name are in the table `spaces`. Do not delete space 1 on a Rulark started with `npm start`, which works only in that space.

### Connecting a repository

The marks Merged, Deployed and Tested of a product's Rules come from the GitHub Actions of the repository connected to it ([ADR 0004](docs/adr/0004-status-evidence-from-ci.md)); no secret is shared. Each side names the other, so nobody receives the data of a repository by connecting it. Once a run of a repository's CI has reached a space, the repository connects in that space alone, where several products can have it; a space that only typed its name loses the connection then:

1. In a Rulark that requires sign-in, open **Settings**, then the product, and connect the repository, which needs the Administers role, or ask your agent, which uses `connect_repository`.
2. In the repository, add a job that names the product. It runs on pushes to `main`, after the job that tests, and also when that one fails:

   ```yaml
   send-status:
     needs: test
     if: ${{ !cancelled() && github.event_name == 'push' && github.ref == 'refs/heads/main' }}
     runs-on: ubuntu-latest
     permissions:
       contents: read
       deployments: read
       id-token: write
       pull-requests: read
     steps:
       - uses: actions/checkout@v4
         with:
           fetch-depth: 0
       - uses: actions/download-artifact@v4
         continue-on-error: true
         with:
           name: test-results
           path: ${{ runner.temp }}/test-results
       - uses: BetoFrega/rulark/send-status@main
         with:
           rulark-url: https://rulark.example.workers.dev
           product: SHOP
           test-reports: |
             ${{ runner.temp }}/test-results/vitest.json
             ${{ runner.temp }}/test-results/playwright.json
   ```

   Each report is the JSON one of Vitest, Jest or Playwright, or a JUnit XML one, which the job that tests uploads as an artifact. A path may be a pattern, such as `TEST-*.xml`. When a listed report is missing, or shows that some tests did not load or run, no test counts as passed. Rulark sees only what a report says: `pytest -x`, or a Java test that calls `System.exit`, leaves tests out without a trace. Keep this job apart from the tests: its token is the one Rulark trusts.

   | Tests in | Write the report with | Name a test of `SHOP-005 v1` |
   | --- | --- | --- |
   | Vitest | `vitest --reporter=json --outputFile=report.json` | `SHOP-005 v1` in its title |
   | Jest | `jest --json --outputFile=report.json` (a `jest-junit` report is refused: it shows a `test.todo` as passed) | `SHOP-005 v1` in its title |
   | Playwright | `--reporter=json` | `SHOP-005 v1` in its title |
   | pytest | `pytest --junitxml=report.xml` | `def test_refunds_SHOP_005_v1` |
   | Go | `gotestsum --junitfile report.xml` | `t.Run("SHOP-005 v1", …)` |
   | RSpec | `rspec --format RspecJunitFormatter --out report.xml` | `SHOP-005 v1` in its description |
   | JUnit with Maven | `target/surefire-reports/TEST-*.xml` | `void refunds_SHOP_005_v1()` |

   When several products share the repository, connect it to each one and run this job once for each, here and in the next step, with `strategy: { fail-fast: false, matrix: { product: [SHOP, GIFT] } }` and `product: ${{ matrix.product }}`. Put the matrix on a job that only sends, not on one that deploys. Rulark refuses a product that is not connected, which fails only the job of that product.
3. Record each production deployment as a [GitHub deployment](https://docs.github.com/en/rest/deployments/deployments) to the environment `production`, as a job with `environment: production` does, and run the action after it, without `test-reports`. [deployment.yml](.github/workflows/deployment.yml) does both for Workers Builds.

A mark needs a merged pull request with a line such as `Implements SHOP-005 v1, SHOP-006 v2` in its description, or one recorded over MCP with `record_pull_request`; for Tested, tests with `SHOP-005 v1` in their names. The CI log lists the Implements lines Rulark cannot use.

### Checking pull requests

A GitHub App of your own adds a check named Rulark to the pull requests into `main` of a connected repository ([ADR 0009](docs/adr/0009-github-app-checks-pull-requests.md)). The check fails when a pull request names a Rule version that no person approved, or one older than the newest approved version. On the Settings page of a product, who administers it can let older versions pass with a warning, or make a pull request that names no Rule fail. To block the merge, require that check in the branch protection of the repository. A repository gets checks once a run of its CI has [reached Rulark](#connecting-a-repository).

1. [Register a GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app) with the webhook URL `https://<your Rulark>/github-webhook`, content type `application/json` and a webhook secret. Give it these repository permissions: **Checks**, read and write; **Pull requests**, read-only. Subscribe it to the events **Pull request** and **Check run**.
2. Generate a private key for the app, and set the secrets `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` (the whole `.pem` file) and `GITHUB_APP_WEBHOOK_SECRET`. The checks start once all three are set.
3. Install the app in the repositories you connected.

A pull request that was already open gets its check at its next push or description change, or after a change to a Rule of the product.

GitHub must reach the webhook: a bot challenge in front of the domain stops its deliveries. The app's settings page lists each delivery and can send it again.

### Deploying Rulark Cloud

Rulark's own Rulark, called Rulark Cloud, is at https://rulark.frega.dev. Its former workers.dev URL (`FORMER_URL` above, set in `wrangler.jsonc`) still answers agents and CI runs that were set up with it; write it nowhere else. Workers Builds, connected to this repository, runs `npm run deploy` on every push to `main`: it applies pending migrations to Neon with the build secret `DATABASE_URL` (Neon's direct connection string), then publishes the Worker of [src/cloud](src/cloud) with `wrangler.jsonc`. Workers Builds then runs its own deploy command, `npx wrangler deploy`, which publishes the same Worker again. Code that only Rulark Cloud runs is in that folder, and `npm run build:worker` fails when the Worker of a hosted Rulark contains any of it ([ADR 0008](docs/adr/0008-cloud-code-in-its-own-folder.md)). A failed migration stops the deploy. The Worker reaches Neon through the Hyperdrive configuration named in `wrangler.jsonc`, with query caching off (ADR 0003), and writes its logs to Workers Logs ([OBSERVABILITY.md](OBSERVABILITY.md)). Claude Code reaches its MCP tools through the plugin below.

A space on Rulark Cloud takes at most 3 members ([CLOUD-035](https://rulark.frega.dev/rules/CLOUD-035)). To give a space its own limit, set the secret `SPACE_MEMBER_LIMITS` of the Worker to a list of `id:limit`, where the limit is a number or `none`, such as `12:10,15:none` (`npx wrangler secret put SPACE_MEMBER_LIMITS`). A secret stays through later deploys, and takes effect at once. An entry that cannot be read is logged as `member_limit.ignored`, and its space keeps the limit of 3.

## Setting up your repository

With your agent connected to a Rulark, ask it to "set up this repository for Rulark". It gets the text from the `get_repository_setup` tool, adds one marked block to `AGENTS.md` that names the product and tells any agent working there what to do with its Rules, and writes it only after you see the diff and say yes. Ask again to update the block, or ask it to remove Rulark from the repository.

## Claude Code plugin

The `rulark` plugin in this repository gives Claude Code the MCP tools of Rulark's own Rulark, at `https://rulark.frega.dev/mcp`, and skills that teach the agent to write Rules (`write-rules`), refine them with a person (`refine-rules`), settle the open questions on them (`resolve-questions`), build from the approved ones (`build-from-rules`), and write a feature request when Rulark itself gets in the way (`request-feature`):

```
/plugin install rulark --marketplace BetoFrega/rulark
```

The first time, sign in through `/mcp` in Claude Code: Rulark asks for GitHub sign-in and consent, and only allowlisted GitHub accounts get in (see "Sign-in on the Workers entry"). A cloud session also needs `rulark.frega.dev` among its environment's allowed hosts.

Cloud sessions get the plugin through the claude.ai account it was added to ([Customize > Plugins](https://claude.ai/customize/plugins)), as a copy taken when the account last pulled this repository. After a change to `plugin/`, bump `version` in [plugin/.claude-plugin/plugin.json](plugin/.claude-plugin/plugin.json); Claude Code uses the version to detect an update ([plugin versions](https://code.claude.com/docs/en/plugins/loading#versions-and-updates)). Then pull it on claude.ai with **Check for updates** on the marketplace, or turn on **Sync automatically** there ([managing plugins](https://claude.com/docs/plugins/overview#manage-installed-plugins)). MCP servers load at session start, so the new copy reaches the next new session.

## Codex

To give Codex Rulark's MCP tools, add the address of your Rulark. Codex asks you to sign in when that Rulark requires it:

```sh
codex mcp add rulark --url https://rulark.example.com/mcp
```

Codex runs the tools that only read without asking, and asks before one that changes something. Where nobody can answer, as in `codex exec`, it cancels that call. To let every Rulark tool run without asking, add to `~/.codex/config.toml`:

```toml
[mcp_servers.rulark]
default_tools_approval_mode = "approve"
```

## Releases

[CHANGELOG.md](CHANGELOG.md) says what each version changes and what to do to update to it. On a push to `main` whose checks pass, CI publishes a release, with its `v` tag, when the version in `package.json` has no tag yet, and takes its notes from the section of that version. The tag goes on the commit of that CI run. To release, a pull request sets the version and renames `## Unreleased` to it. Merging it publishes the release, so keep it a draft until the maintainer says to publish.

## Develop

```sh
npm run check   # lint, typecheck, tests on Node and inside the Workers runtime, both Workers builds
```

The accessibility tests run axe in Chromium through Playwright (`npx playwright install chromium` once). Tests need three databases: `rulark_test_node`, `rulark_test_workers` and `rulark_test_copy`. Both run on `postgres://postgres:postgres@127.0.0.1:5432`; set `TEST_DATABASE_URL` to point the Node tests elsewhere (the Workers tests use the Hyperdrive `localConnectionString` in `wrangler.hosted.jsonc`).

Architecture decisions live in [docs/adr](docs/adr). Work for the current slice lives in [.scratch/slice-4/issues](.scratch/slice-4/issues).

## License

Server and web app: AGPL-3.0 ([LICENSE](LICENSE)). The Claude Code plugin in [plugin](plugin), the GitHub Action in [send-status](send-status), and the CLI, SDK, MCP client and export format when they exist: Apache-2.0, so `LICENSE` does not cover their folders.
