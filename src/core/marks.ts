import { and, desc, eq, isNull, or } from "drizzle-orm";
import type { Db } from "../db/client";
import { productRepositories, statusEvidence, type StatusEvidence } from "../db/space-schema";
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

export interface Evidence {
  // The address of the repository.
  url: string;
  // First merged first.
  pullRequests: Extract<StatusEvidence, { kind: "pull_requests" }>["pullRequests"];
  deployed: Set<number>;
  tests: { runId: number; versions: Extract<StatusEvidence, { kind: "tests" }>["versions"] } | undefined;
}

// The evidence that counts now, by the id of the product: the latest that the repository connected to it sent for it.
export async function loadEvidence(q: Db | Tx): Promise<Map<number, Evidence>> {
  const { repositoryId, repository, runId, kind, sequence, id, content } = statusEvidence;
  const { productId } = productRepositories;
  const rows = await q
    .selectDistinctOn([productId, kind], { productId, repository, runId, content })
    .from(statusEvidence)
    .innerJoin(productRepositories, and(eq(productRepositories.githubId, repositoryId), or(eq(statusEvidence.productId, productId), isNull(statusEvidence.productId))))
    .orderBy(desc(productId), desc(kind), desc(sequence), desc(id));
  const byProduct = new Map<number, Evidence>();
  for (const [product, own] of Map.groupBy(rows, (r) => r.productId)) {
    const evidence: Evidence = { url: `https://github.com/${own[0]!.repository}`, pullRequests: [], deployed: new Set(), tests: undefined };
    for (const { content, runId } of own) {
      if (content.kind === "pull_requests") evidence.pullRequests = content.pullRequests.toSorted((a, b) => Date.parse(a.mergedAt) - Date.parse(b.mergedAt));
      else if (content.kind === "deployment") evidence.deployed = new Set(content.pullRequests);
      else evidence.tests = { runId, versions: content.versions };
    }
    byProduct.set(product, evidence);
  }
  return byProduct;
}

// evidence: what the repository of the Rule's product sent, or undefined without any.
export function marksOf(rule: { row: number; versions: RuleVersion[]; takes: Take[] }, evidence: Evidence | undefined): Marks {
  if (!evidence) return { merged: null, deployed: null, tested: null };
  const { url, pullRequests, deployed, tests } = evidence;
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
    return pullRequests
      .map((pr) => ({ ...pr, url: `${url}/pull/${pr.number}` }))
      .filter((pr) => pr.url.toLowerCase() === recorded || pr.implements.some((i) => i.rule === rule.row && i.version === version));
  };
  return {
    merged: newest((version) => builtBy(version)[0]?.url),
    deployed: newest((version) => (builtBy(version).some((pr) => deployed.has(pr.number)) ? `${url}/deployments/production` : undefined)),
    tested: newest((version) => (tests?.versions.some((v) => v.rule === rule.row && v.version === version && v.passed) ? `${url}/actions/runs/${tests.runId}` : undefined)),
  };
}
