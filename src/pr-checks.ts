import { and, eq, inArray, isNotNull } from "drizzle-orm";
import { type CheckData, judge, loadCheckData, rulesOf } from "./core/pr-check";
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
  // Checks again the open pull requests that name one of these Rules, after the action that changed them.
  rulesChanged(space: number, ids: string[]): void;
}

export interface PrCheckOptions {
  app: GitHubAppConfig;
  // The address of this Rulark, which the links of the checks start with.
  origin: string;
  // Runs the work on a database connection of its own, after the response of the request that asked for it.
  later(work: (db: Db) => Promise<void>): void;
  log: Log;
  fetch?: typeof fetch;
}

export function createPrChecks({ app, origin, later, log, fetch }: PrCheckOptions): PrChecks {
  const github = githubApp(app, fetch);
  const rulesUrl = `${origin}/rules/`;

  // Undefined when no space has proved the repository, and then it gets no check.
  async function dataOf(db: Db, repository: Repository): Promise<CheckData | undefined> {
    const space = await spaceOfRepository(db, repository.id);
    return space === undefined ? undefined : inSpace(db, space, (tx) => loadCheckData(tx, repository.id));
  }

  async function check(db: Db, installation: number, repository: Repository, pick: (all: GitHubPullRequest[]) => GitHubPullRequest[], wanted: (data: CheckData, pr: { url: string; description: string }) => boolean = () => true) {
    const data = await dataOf(db, repository);
    if (!data) return;
    const inRepository = await github.inInstallation(installation, repository);
    for (const pr of pick(await inRepository.openPullRequestsIntoMain())) {
      const named = { url: `https://github.com/${repository.full_name}/pull/${pr.number}`, description: pr.body ?? "" };
      if (wanted(data, named)) await inRepository.addCheck(pr.head.sha, judge(data, named, rulesUrl));
    }
  }

  async function refresh(db: Db, space: number, ids: string[]) {
    const prefixes = ids.flatMap((id) => prefixOf(id)?.toUpperCase() ?? []);
    const connected = await inSpace(db, space, (tx) =>
      tx
        .select({ githubId: productRepositories.githubId, name: productRepositories.name })
        .from(productRepositories)
        .innerJoin(products, eq(products.id, productRepositories.productId))
        .where(and(inArray(products.prefix, prefixes), isNotNull(productRepositories.githubId))),
    );
    for (const { githubId, name } of new Map(connected.map((c) => [c.githubId, c])).values()) {
      const installation = await github.installationOf(name);
      if (installation === undefined) continue;
      await check(db, installation, { id: githubId!, full_name: name }, (all) => all, (data, pr) => [...rulesOf(data, pr)].some((id) => ids.includes(id)));
    }
  }

  return {
    webhookSecret: app.webhookSecret,
    async onPullRequest(db, { installation, repository, pullRequest }) {
      const data = await dataOf(db, repository);
      if (!data || pullRequest.base.ref !== "main") return;
      const named = { url: `https://github.com/${repository.full_name}/pull/${pullRequest.number}`, description: pullRequest.body ?? "" };
      await (await github.inInstallation(installation, repository)).addCheck(pullRequest.head.sha, judge(data, named, rulesUrl));
    },
    onRerun: (db, { installation, repository, headSha }) => check(db, installation, repository, (all) => all.filter((pr) => pr.head.sha === headSha)),
    rulesChanged(space, ids) {
      later(async (db) => {
        try {
          await refresh(db, space, ids);
        } catch (error) {
          log("pr_check.refresh_failed", { space, rules: ids, error: describeError(error) });
        }
      });
    },
  };
}
