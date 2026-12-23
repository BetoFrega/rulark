import type { Db } from "../db/client";
import { ruleVersions, statusEvidence, type StatusEvidence } from "../db/schema";
import { formatRuleId } from "./rules";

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
  repositoryId: number;
  repository: string;
  runId: number;
}

// Stores the evidence and returns, as text for the CI log, each version on an Implements line that Rulark cannot use.
export async function saveStatusReport(db: Db, source: ReportSource, report: StatusReport): Promise<string[]> {
  const known = await db.select({ rule: ruleVersions.ruleId, version: ruleVersions.number }).from(ruleVersions);
  const ignored: string[] = [];
  const pullRequests = report.pullRequests.map(({ number, mergedAt, description }) => ({
    number,
    mergedAt,
    implements: implementsLines(description).flatMap(({ rule, version }) => {
      const problem =
        version === undefined
          ? `${formatRuleId(rule)} has no version, as in ${formatRuleId(rule)} v1`
          : !known.some((k) => k.rule === rule)
            ? `${formatRuleId(rule)} does not exist`
            : !known.some((k) => k.rule === rule && k.version === version)
              ? `${formatRuleId(rule)} has no v${version}`
              : undefined;
      if (problem) ignored.push(`Pull request #${number}: ${problem}.`);
      return problem || version === undefined ? [] : [{ rule, version }];
    }),
  }));

  const evidence: { sequence: number; content: StatusEvidence }[] = [{ sequence: 0, content: { kind: "pull_requests", pullRequests } }];
  if (report.deployment) evidence.push({ sequence: report.deployment.id, content: { kind: "deployment", pullRequests: report.deployment.pullRequests } });
  if (report.tests) evidence.push({ sequence: source.runId, content: { kind: "tests", runId: source.runId, versions: testedVersions(report.tests) } });
  const { repositoryId, repository } = source;
  await db.insert(statusEvidence).values(evidence.map((e) => ({ repositoryId, repository, kind: e.content.kind, ...e })));
  return ignored;
}

// The Rules on the lines of a pull request's description that start with Implements, such as "Implements RULE-005 v1,
// RULE-006 v2". An id may be a link. Comments and code blocks do not count: they hold templates and samples.
function implementsLines(description: string): { rule: number; version: number | undefined }[] {
  return description
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/^ *(```|~~~)[\s\S]*?^ *\1/gm, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .split(/\r?\n/)
    .filter((line) => /^[\s*>-]*Implements:?[\s*]+RULE-\d/i.test(line))
    .flatMap((line) => [...line.matchAll(/\bRULE-(\d+)(?:\s+v(\d+))?\b/gi)].map(([, rule, version]) => ({ rule: Number(rule), version: version === undefined ? undefined : Number(version) })));
}

// Each version named by a test, which passed when every test that names it did.
function testedVersions(tests: { name: string; passed: boolean }[]) {
  const named = tests.flatMap(({ name, passed }) =>
    [...name.matchAll(/\bRULE-(\d+) v(\d+)\b/gi)].map(([, rule, version]) => ({ rule: Number(rule), version: Number(version), passed })),
  );
  return [...Map.groupBy(named, (n) => `${n.rule} ${n.version}`).values()].map((same) => ({ ...same[0]!, passed: same.every((n) => n.passed) }));
}
