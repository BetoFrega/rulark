import { and, eq, ne } from "drizzle-orm";
import type { Db } from "../db/client";
import { productRepositories, products, rules, ruleVersions, statusEvidence, type StatusEvidence } from "../db/space-schema";
import { connectedTo, type Product } from "./products";
import { formatRuleId, type Tx } from "./rules";

// What the CI of a connected repository read on its main branch (ADR 0004).
export interface StatusReport {
  // Every pull request merged into main.
  pullRequests: { number: number; mergedAt: string; description: string }[];
  // The latest successful production deployment, or null before the first one.
  deployment: { id: number; pullRequests: number[] } | null;
  // The outcome of the tests, from a run that tests; left out by any other run.
  tests?: { name: string; passed: boolean }[];
}

export interface ReportSource {
  // The product that the repository is connected to.
  product: Product & { id: number };
  repositoryId: number;
  repository: string;
  runId: number;
}

// Stores the evidence and returns, as text for the CI log, each version on an Implements line that Rulark cannot use.
export async function saveStatusReport(db: Db | Tx, source: ReportSource, report: StatusReport): Promise<string[]> {
  const versions = await db
    .select({ number: rules.number, rule: rules.id, version: ruleVersions.number })
    .from(ruleVersions)
    .innerJoin(rules, eq(rules.id, ruleVersions.ruleId))
    .where(eq(rules.productId, source.product.id));
  const known = Map.groupBy(versions, (v) => formatRuleId(source.product.prefix, v.number));
  // The Rules of the other products of the same repository are theirs to count.
  const others = await db
    .select({ prefix: products.prefix })
    .from(products)
    .innerJoin(productRepositories, eq(productRepositories.productId, products.id))
    .where(and(connectedTo({ githubId: source.repositoryId, name: source.repository }), ne(products.id, source.product.id)));
  const ignored: string[] = [];
  const pullRequests = report.pullRequests.map(({ number, mergedAt, description }) => ({
    number,
    mergedAt,
    implements: implementsLines(description).flatMap(({ id, version }) => {
      const found = known.get(id);
      const ref = found?.find((k) => k.version === version);
      if (ref) return [{ rule: ref.rule, version: ref.version }];
      if (others.some((o) => id.startsWith(`${o.prefix}-`))) return [];
      const problem = !id.startsWith(`${source.product.prefix}-`) ? `${id} is not a Rule of ${source.product.name} (${source.product.prefix})` : !found ? `${id} does not exist` : version === undefined ? `${id} has no version, as in ${id} v1` : `${id} has no v${version}`;
      ignored.push(`Pull request #${number}: ${problem}.`);
      return [];
    }),
  }));

  const evidence: { sequence: number; content: StatusEvidence }[] = [{ sequence: 0, content: { kind: "pull_requests", pullRequests } }];
  if (report.deployment) evidence.push({ sequence: report.deployment.id, content: { kind: "deployment", pullRequests: report.deployment.pullRequests } });
  if (report.tests) evidence.push({ sequence: source.runId, content: { kind: "tests", versions: testedVersions(report.tests, (id) => known.get(id)?.[0]!.rule) } });
  const { repositoryId, repository, runId } = source;
  await db.insert(statusEvidence).values(evidence.map((e) => ({ productId: source.product.id, repositoryId, repository, runId, kind: e.content.kind, ...e })));
  return ignored;
}

// The Rules on the lines of a pull request's description that start with Implements, such as "Implements SHOP-005 v1,
// SHOP-006 v2". An id may be a link. Comments and code blocks do not count: they hold templates and samples. As on
// GitHub, one that is never closed runs to the end.
export function implementsLines(description: string): { id: string; version: number | undefined }[] {
  return withoutCodeBlocks(description.replace(/<!--[\s\S]*?(?:-->|$)/g, "").split(/\r?\n/))
    .map((line) => line.replace(/\[([^[\]]*)\]\([^()]*\)/g, "$1"))
    .filter((line) => /^[\s*>-]*Implements:?[\s*]+[A-Z]{2,10}-\d/i.test(line))
    .flatMap((line) => [...line.matchAll(/\b([A-Z]{2,10})-(\d+)(?:\s+v(\d+))?\b/gi)].map(([, prefix, number, version]) => ({ id: idOf(prefix!, number!), version: version === undefined ? undefined : Number(version) })));
}

function idOf(prefix: string, number: string): string {
  return formatRuleId(prefix.toUpperCase(), Number(number));
}

// A block ends at a fence of the same character, at least as long as the one that opened it.
function withoutCodeBlocks(lines: string[]): string[] {
  let open: string | undefined;
  return lines.filter((line) => {
    const fence = /^ *(`{3,}|~{3,})(.*)$/.exec(line);
    if (open === undefined) {
      open = fence?.[1];
      return !fence;
    }
    if (fence?.[1]!.startsWith(open) && !fence[2]!.trim()) open = undefined;
    return false;
  });
}

// Each version named by a test, with underscores allowed for the hyphen and the space, as test tools and method names
// need them. It passed when every test that names it did. ruleOf: the row of the Rule with an id.
function testedVersions(tests: { name: string; passed: boolean }[], ruleOf: (id: string) => number | undefined) {
  const named = tests.flatMap(({ name, passed }) =>
    [...name.matchAll(/(?<![A-Z0-9])([A-Z]{2,10})[-_](\d+)[ _]v(\d+)(?![A-Z0-9])/gi)].flatMap(([, prefix, number, version]) => {
      const rule = ruleOf(idOf(prefix!, number!));
      return rule === undefined ? [] : [{ rule, version: Number(version), passed }];
    }),
  );
  return [...Map.groupBy(named, (n) => `${n.rule} ${n.version}`).values()].map((same) => ({ ...same[0]!, passed: same.every((n) => n.passed) }));
}
