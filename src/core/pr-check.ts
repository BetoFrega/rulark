import { eq, inArray } from "drizzle-orm";
import { deltaTakes, productRepositories, products, ruleMoves, rules, ruleVersions } from "../db/space-schema";
import { formatRuleId, type Tx } from "./rules";
import { implementsLines } from "./status-report";

export interface PullRequestToCheck {
  // Its address on GitHub, as https://github.com/acme/shop/pull/12.
  url: string;
  description: string;
}

export interface CheckResult {
  conclusion: "success" | "failure";
  title: string;
  // Markdown. It names Rules and versions, and holds none of their text, because whoever sees the pull request reads it.
  summary: string;
}

interface KnownRule {
  versions: { number: number; approvedAt: Date | null; withdrawnAt: Date | null; replacedAt: Date | null }[];
  archived: boolean;
  takes: { toVersion: number; releasedAt: Date | null; pullRequest: string | null }[];
}

// What the check of a repository's pull requests needs, by the id of each Rule of the products connected to it.
export type CheckData = Map<string, KnownRule>;

// Reads only ids, numbers and states, so it needs no key of the space. Undefined when no product has proved a connection to
// the repository: only a CI run that reached the space stores GitHub's id.
export async function loadCheckData(tx: Tx, repositoryId: number): Promise<CheckData | undefined> {
  const connected = await tx
    .select({ id: products.id, prefix: products.prefix })
    .from(products)
    .innerJoin(productRepositories, eq(productRepositories.productId, products.id))
    .where(eq(productRepositories.githubId, repositoryId));
  if (connected.length === 0) return undefined;
  const rows = await tx.select({ row: rules.id, number: rules.number, productId: rules.productId }).from(rules).where(inArray(rules.productId, connected.map((p) => p.id)));
  const ids = rows.map((r) => r.row);
  const versions = await tx
    .select({ row: ruleVersions.ruleId, number: ruleVersions.number, approvedAt: ruleVersions.approvedAt, withdrawnAt: ruleVersions.withdrawnAt, replacedAt: ruleVersions.replacedAt })
    .from(ruleVersions)
    .where(inArray(ruleVersions.ruleId, ids));
  const moves = await tx.select({ row: ruleMoves.ruleId, to: ruleMoves.to }).from(ruleMoves).where(inArray(ruleMoves.ruleId, ids)).orderBy(ruleMoves.id);
  const takes = await tx
    .select({ row: deltaTakes.ruleId, toVersion: deltaTakes.toVersion, releasedAt: deltaTakes.releasedAt, pullRequest: deltaTakes.pullRequest })
    .from(deltaTakes)
    .where(inArray(deltaTakes.ruleId, ids));
  const versionsOf = Map.groupBy(versions, (v) => v.row);
  const takesOf = Map.groupBy(takes, (t) => t.row);
  const lastMove = new Map(moves.map((m) => [m.row, m.to]));
  const prefixes = new Map(connected.map((p) => [p.id, p.prefix]));
  return new Map(
    rows.map(({ row, number, productId }) => [
      formatRuleId(prefixes.get(productId)!, number),
      { versions: versionsOf.get(row) ?? [], archived: lastMove.get(row) === "archived", takes: takesOf.get(row) ?? [] },
    ]),
  );
}

const sameAddress = (a: string | null, b: string) => a?.toLowerCase() === b.toLowerCase();

// The Rules whose change can alter the result: those on its Implements lines, and those of any take that recorded it, a
// released one included.
export function rulesOf(data: CheckData, pr: PullRequestToCheck): Set<string> {
  const recorded = [...data].filter(([, rule]) => rule.takes.some((t) => sameAddress(t.pullRequest, pr.url))).map(([id]) => id);
  return new Set([...implementsLines(pr.description).map((i) => i.id), ...recorded]);
}

interface Finding {
  outcome: "Fails" | "Warning" | "Passes";
  id: string;
  version: number | undefined;
  why: string;
  // False for a Rule or version that Rulark does not have, which has no page to link.
  known: boolean;
}

function judgeVersion(data: CheckData, id: string, version: number | undefined): Finding {
  const finding = (outcome: Finding["outcome"], why: string, known = true): Finding => ({ outcome, id, version, why, known });
  const rule = data.get(id);
  if (!rule) return finding("Fails", "Rulark has no such Rule in a product connected to this repository.", false);
  if (version === undefined) return finding("Fails", `The Implements line gives no version, as in ${id} v1.`);
  const found = rule.versions.find((v) => v.number === version);
  if (!found) return finding("Fails", "The Rule has no such version.", false);
  if (rule.archived) return finding("Fails", "The Rule is archived.");
  if (!found.approvedAt) {
    if (found.withdrawnAt) return finding("Fails", "This version was withdrawn before anyone approved it.");
    if (found.replacedAt) return finding("Fails", "Another version replaced this one before anyone approved it.");
    return finding("Fails", "No person has approved this version. A person can approve it on the page of the Rule.");
  }
  const newest = Math.max(...rule.versions.filter((v) => v.approvedAt).map((v) => v.number));
  return newest > version ? finding("Warning", `Approved, but v${newest} is newer and approved too.`) : finding("Passes", "Approved.");
}

// rulesUrl: the address that the pages of the Rules start with, such as https://rulark.example/rules/.
export function judge(data: CheckData, pr: PullRequestToCheck, rulesUrl: string): CheckResult {
  const recorded = [...data].flatMap(([id, rule]) => rule.takes.filter((t) => t.releasedAt === null && sameAddress(t.pullRequest, pr.url)).map((t) => ({ id, version: t.toVersion })));
  const named = new Map([...implementsLines(pr.description), ...recorded].map((n) => [`${n.id} v${n.version}`, n]));
  if (named.size === 0) {
    return {
      conclusion: "success",
      title: "This pull request names no Rule",
      summary: "It has no Implements line, and no agent recorded it for a Delta. Rulark does not read the code, so it cannot tell whether this change needs a Rule.",
    };
  }
  const findings = [...named.values()].map(({ id, version }) => judgeVersion(data, id, version));
  const failed = findings.filter((f) => f.outcome === "Fails").length;
  const title = failed
    ? `${failed} of ${findings.length} Rule ${findings.length === 1 ? "version fails" : "versions fail"}`
    : findings.some((f) => f.outcome === "Warning")
      ? "Passed with a warning: a newer version is approved"
      : "Every Rule version named here is approved";
  const summary = findings.map(({ outcome, id, version, why, known }) => `- **${outcome}:** ${known ? `[${id}](${rulesUrl}${id})` : id}${version === undefined ? "" : ` v${version}`}. ${why}`).join("\n");
  return { conclusion: failed ? "failure" : "success", title, summary };
}
