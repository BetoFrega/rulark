import { eq } from "drizzle-orm";
import { type CheckData, judge, loadCheckData } from "./core/pr-check";
import { prefixOf } from "./core/rules";
import { inSpace, spaceOfRepository } from "./core/spaces";
import type { Db } from "./db/client";
import { productRepositories, products } from "./db/space-schema";
import { githubApp, type GitHubAppConfig, type GitHubPullRequest, type Repository } from "./github-app";
import { describeError, type Log } from "./log";

export interface PrChecks {
  webhookSecret: string;
  // Checks one pull request, or the open ones of a commit, when GitHub says so.
  onPullRequest(db: Db, event: { installation: number; repository: Repository; pullRequest: GitHubPullRequest }): Promise<void>;
  onRerun(db: Db, event: { installation: number; repository: Repository; headSha: string }): Promise<void>;
  // Checks again the open pull requests of the repositories of these Rules' products, after the action that changed them.
  rulesChanged(space: number, ids: string[]): void;
}

export interface PrCheckOptions {
  app: GitHubAppConfig;
  // The address of this Rulark, which the links of the checks start with.
  origin: string;
  // Runs the work on a database connection of its own, after the response of the request that asked for it, and calls
  // failed when the work or its connection fails.
  later(work: (db: Db) => Promise<void>, failed: (error: unknown) => void): void;
  log: Log;
  fetch?: typeof fetch;
}

export function createPrChecks({ app, origin, later, log, fetch }: PrCheckOptions): PrChecks {
  const github = githubApp(app, fetch);
  const rulesUrl = `${origin}/rules/`;

  // The space that proved the repository, and a reader of what its checks need. Undefined without one, and then the repository
  // gets no check.
  async function proven(db: Db, { id, full_name }: Repository): Promise<(() => Promise<CheckData>) | undefined> {
    const space = await spaceOfRepository(db, id);
    return space === undefined ? undefined : () => inSpace(db, space, (tx) => loadCheckData(tx, { githubId: id, name: full_name }));
  }

  function resultFor(data: CheckData, repository: Repository, pr: GitHubPullRequest) {
    return judge(data, { url: `https://github.com/${repository.full_name}/pull/${pr.number}`, description: pr.body ?? "" }, rulesUrl);
  }

  // The data is read after GitHub told what is open, just before posting, so an older state does not land last.
  async function checkOpen(db: Db, installation: number, repository: Repository, pick: (all: GitHubPullRequest[]) => GitHubPullRequest[]) {
    const load = await proven(db, repository);
    if (!load) return;
    const inRepository = await github.inInstallation(installation, repository);
    const open = pick(await inRepository.openPullRequestsIntoMain());
    if (open.length === 0) return;
    const data = await load();
    for (const pr of open) {
      // One that GitHub refuses leaves the others to be checked.
      try {
        await inRepository.addCheck(pr.head.sha, resultFor(data, repository, pr));
      } catch (error) {
        log("pr_check.failed", { repository: repository.full_name, pullRequest: pr.number, error: describeError(error) });
      }
    }
  }

  async function refresh(db: Db, space: number, ids: string[]) {
    const prefixes = new Set(ids.flatMap((id) => prefixOf(id)?.toUpperCase() ?? []));
    const connections = await inSpace(db, space, (tx) =>
      tx
        .select({ prefix: products.prefix, githubId: productRepositories.githubId, name: productRepositories.name })
        .from(productRepositories)
        .innerJoin(products, eq(products.id, productRepositories.productId)),
    );
    const provenIds = new Map(connections.flatMap((c) => (c.githubId === null ? [] : [[c.name.toLowerCase(), c.githubId]])));
    const repositories = new Map(
      connections
        .filter((c) => prefixes.has(c.prefix))
        .flatMap(({ githubId, name }) => {
          const id = githubId ?? provenIds.get(name.toLowerCase());
          return id === undefined ? [] : [[id, name] as const];
        }),
    );
    for (const [id, name] of repositories) {
      const installation = await github.installationOf(name);
      if (installation !== undefined) await checkOpen(db, installation, { id, full_name: name }, (all) => all);
    }
  }

  return {
    webhookSecret: app.webhookSecret,
    async onPullRequest(db, { installation, repository, pullRequest }) {
      const load = await proven(db, repository);
      if (!load || pullRequest.base.ref !== "main") return;
      const inRepository = await github.inInstallation(installation, repository);
      // As it is now: deliveries can arrive out of order, or be sent again days later.
      const current = await inRepository.pullRequest(pullRequest.number);
      await inRepository.addCheck(current.head.sha, resultFor(await load(), repository, current));
    },
    onRerun: (db, { installation, repository, headSha }) => checkOpen(db, installation, repository, (all) => all.filter((pr) => pr.head.sha === headSha)),
    rulesChanged(space, ids) {
      later(
        (db) => refresh(db, space, ids),
        (error) => log("pr_check.refresh_failed", { space, rules: ids, error: describeError(error) }),
      );
    },
  };
}
