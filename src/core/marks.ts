import { and, desc, eq, max, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import type { SpaceDb } from "./texts";
import { productRepositories, products, statusEvidence, type StatusEvidence } from "#space-tables";
import type { RuleVersion, Take, Tx } from "./rules";

export const markNames = ["merged", "deployed", "tested"] as const;
export type MarkName = (typeof markNames)[number];

// The newest version the evidence covers. url: the pull request, deployment or CI run on GitHub that proves it.
export interface Mark {
  version: number;
  url: string;
  // A newer version is approved.
  outdated: boolean;
  // A person approved the version and then withdrew the approval.
  approvalWithdrawn: boolean;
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
  const ranked = q
    .select({ productId, repository, runId, kind, content, place: sql<number>`row_number() over (partition by ${productId}, ${kind} order by ${sequence} desc, ${id} desc)`.as("place") })
    .from(statusEvidence)
    .innerJoin(productRepositories, and(eq(productRepositories.githubId, repositoryId), eq(statusEvidence.productId, productId)))
    .as("ranked");
  const rows = await q.select({ productId: ranked.productId, repository: ranked.repository, runId: ranked.runId, content: ranked.content }).from(ranked).where(eq(ranked.place, 1)).orderBy(desc(ranked.productId), desc(ranked.kind));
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

// When the latest status that counts now arrived, by the prefix of the product; a product with none is left out.
export async function lastStatusReceived(q: SpaceDb): Promise<Map<string, Date>> {
  const rows = await q
    .select({ prefix: products.prefix, at: max(statusEvidence.receivedAt) })
    .from(statusEvidence)
    .innerJoin(productRepositories, and(eq(productRepositories.githubId, statusEvidence.repositoryId), eq(statusEvidence.productId, productRepositories.productId)))
    .innerJoin(products, eq(products.id, productRepositories.productId))
    .where(q.visible)
    .groupBy(products.prefix);
  return new Map(rows.map(({ prefix, at }) => [prefix, at!]));
}

type Built = { row: number; versions: RuleVersion[]; takes: Take[] };

// A withdrawal releases the take in its own transaction, so releasedAt and withdrawnAt are the same instant.
// The merged pull requests that build a version: they say so, or whoever holds its Delta did. A take that ended because the
// approval of the version was withdrawn still counts, so code merged afterwards shows.
function builtBy(rule: Built, { url, pullRequests }: Evidence, version: RuleVersion) {
  const withdrawn = new Set(version.approvalWithdrawals.map((w) => w.withdrawnAt.getTime()));
  const recorded = new Set(
    rule.takes.filter((t) => t.toVersion === version.number && (t.releasedAt === null || withdrawn.has(t.releasedAt.getTime()))).map((t) => t.pullRequest?.toLowerCase()),
  );
  return pullRequests
    .map((pr) => ({ ...pr, url: `${url}/pull/${pr.number}` }))
    .filter((pr) => recorded.has(pr.url.toLowerCase()) || pr.implements.some((i) => i.rule === rule.row && i.version === version.number));
}

export function isMerged(rule: Built, evidence: Evidence | undefined, version: RuleVersion): boolean {
  return evidence !== undefined && builtBy(rule, evidence, version).length > 0;
}

// evidence: what the repository of the Rule's product sent, or undefined without any.
export function marksOf(rule: Built, evidence: Evidence | undefined): Marks {
  if (!evidence) return { merged: null, deployed: null, tested: null };
  const { url, deployed, tests } = evidence;
  const marked = rule.versions.filter((v) => v.approvedAt !== null || v.approvalWithdrawals.length > 0).sort((a, b) => b.number - a.number);
  const inEffect = marked.find((v) => v.approvedAt !== null)?.number ?? 0;
  const newest = (proof: (version: RuleVersion) => string | undefined): Mark | null => {
    for (const version of marked) {
      const url = proof(version);
      if (url) return { version: version.number, url, outdated: version.number < inEffect, approvalWithdrawn: version.approvedAt === null };
    }
    return null;
  };
  return {
    merged: newest((version) => builtBy(rule, evidence, version)[0]?.url),
    deployed: newest((version) => (builtBy(rule, evidence, version).some((pr) => deployed.has(pr.number)) ? `${url}/deployments/production` : undefined)),
    tested: newest((version) => (tests?.versions.some((v) => v.rule === rule.row && v.version === version.number && v.passed) ? `${url}/actions/runs/${tests.runId}` : undefined)),
  };
}
