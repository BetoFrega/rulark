import { desc } from "drizzle-orm";
import type { Db } from "../db/client";
import { statusEvidence, type StatusEvidence } from "../db/schema";
import type { RuleVersion, Take, Tx } from "./rules";

export const markNames = ["merged", "deployed", "tested"] as const;
export type MarkName = (typeof markNames)[number];

// The newest version the evidence covers. url: the pull request, deployment or CI run on GitHub that proves it.
export interface Mark {
  version: number;
  url: string;
  // A newer version is approved.
  outdated: boolean;
}
export type Marks = Record<MarkName, Mark | null>;

export interface RepositoryEvidence {
  url: string;
  // First merged first.
  pullRequests: Extract<StatusEvidence, { kind: "pull_requests" }>["pullRequests"];
  deployed: Set<number>;
  tests: { runId: number; versions: Extract<StatusEvidence, { kind: "tests" }>["versions"] } | undefined;
}

// The evidence that counts now, for each repository that sent any.
export async function loadEvidence(q: Db | Tx): Promise<RepositoryEvidence[]> {
  const { repositoryId, repository, runId, kind, sequence, id, content } = statusEvidence;
  const rows = await q
    .selectDistinctOn([repositoryId, kind], { repositoryId, repository, runId, content })
    .from(statusEvidence)
    .orderBy(desc(repositoryId), desc(kind), desc(sequence), desc(id));
  return [...Map.groupBy(rows, (r) => r.repositoryId).values()].map((own) => {
    const evidence: RepositoryEvidence = { url: `https://github.com/${own[0]!.repository}`, pullRequests: [], deployed: new Set(), tests: undefined };
    for (const { content, runId } of own) {
      if (content.kind === "pull_requests") evidence.pullRequests = content.pullRequests.toSorted((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt));
      else if (content.kind === "deployment") evidence.deployed = new Set(content.pullRequests);
      else evidence.tests = { runId, versions: content.versions };
    }
    return evidence;
  });
}

export function marksOf(rule: { number: number; versions: RuleVersion[]; takes: Take[] }, evidence: RepositoryEvidence[]): Marks {
  const approved = rule.versions.filter((v) => v.approvedAt !== null).map((v) => v.number).sort((a, b) => b - a);
  const newest = (proof: (version: number) => string | undefined): Mark | null => {
    for (const version of approved) {
      const url = proof(version);
      if (url) return { version, url, outdated: version < approved[0]! };
    }
    return null;
  };
  // The merged pull requests that build a version: they say so, or whoever holds its Delta did.
  const builtBy = (version: number) => {
    const recorded = rule.takes.find((t) => t.releasedAt === null && t.toVersion === version)?.pullRequest?.toLowerCase();
    return evidence.flatMap((repository) =>
      repository.pullRequests
        .map((pr) => ({ ...pr, repository, url: `${repository.url}/pull/${pr.number}` }))
        .filter((pr) => pr.url.toLowerCase() === recorded || pr.implements.some((i) => i.rule === rule.number && i.version === version)),
    );
  };
  return {
    merged: newest((version) => builtBy(version)[0]?.url),
    deployed: newest((version) => {
      const deployed = builtBy(version).find((pr) => pr.repository.deployed.has(pr.number));
      return deployed && `${deployed.repository.url}/deployments/production`;
    }),
    tested: newest((version) => {
      const runs = evidence.flatMap(({ url, tests }) =>
        (tests?.versions ?? []).filter((v) => v.rule === rule.number && v.version === version).map(({ passed }) => ({ passed, url: `${url}/actions/runs/${tests!.runId}` })),
      );
      return runs.every((r) => r.passed) ? runs[0]?.url : undefined;
    }),
  };
}
