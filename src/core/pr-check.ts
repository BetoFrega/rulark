import { eq, inArray } from "drizzle-orm";
import { approvalWithdrawals, deltaTakes, productRepositories, products, ruleMoves, rules, ruleVersions } from "#space-tables";
import { connectedTo } from "./products";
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
  versions: { number: number; approved: boolean; approvalWithdrawn: boolean; withdrawnAt: Date | null; replacedAt: Date | null }[];
  archived: boolean;
  // Those an agent holds, and those a withdrawal of the approval ended: the pull request still builds that version.
  takes: { toVersion: number; pullRequest: string | null }[];
  passesOlder: boolean;
}

// What the check of a repository's pull requests needs from the products connected to it.
export interface CheckData {
  // Their Rules, by id.
  rules: Map<string, KnownRule>;
  // Those that fail a pull request with no Rule, by name. Undefined for a restricted one, whose name whoever reads the pull
  // request may not see (RULARK-061).
  requireRule: (string | undefined)[];
}

// Reads no text of a Rule, so it needs no key of the space. repository: one that a CI run proved in this space, so a
// product that only typed its name counts too, as for the evidence of the marks.
export async function loadCheckData(tx: Tx, repository: { githubId: number; name: string }): Promise<CheckData> {
  const connected = await tx
    .select({ id: products.id, name: products.name, prefix: products.prefix, passesOlder: products.checkPassesOlderVersions, failsWithoutRule: products.checkFailsWithoutRule, restricted: products.restricted })
    .from(products)
    .innerJoin(productRepositories, eq(productRepositories.productId, products.id))
    .where(connectedTo(repository))
    .orderBy(products.prefix);
  // By a join and not by the ids of the Rules: SQLite takes 100 parameters in a query, and a product can have more Rules.
  const ofConnected = inArray(rules.productId, connected.map((p) => p.id));
  const rows = await tx.select({ row: rules.id, number: rules.number, productId: rules.productId }).from(rules).where(ofConnected);
  const versions = await tx
    .select({ id: ruleVersions.id, row: ruleVersions.ruleId, number: ruleVersions.number, approvedAt: ruleVersions.approvedAt, withdrawnAt: ruleVersions.withdrawnAt, replacedAt: ruleVersions.replacedAt })
    .from(ruleVersions)
    .innerJoin(rules, eq(rules.id, ruleVersions.ruleId))
    .where(ofConnected);
  const moves = await tx.select({ row: ruleMoves.ruleId, to: ruleMoves.to }).from(ruleMoves).innerJoin(rules, eq(rules.id, ruleMoves.ruleId)).where(ofConnected).orderBy(ruleMoves.id);
  const takes = await tx
    .select({ row: deltaTakes.ruleId, toVersion: deltaTakes.toVersion, releasedAt: deltaTakes.releasedAt, pullRequest: deltaTakes.pullRequest })
    .from(deltaTakes)
    .innerJoin(rules, eq(rules.id, deltaTakes.ruleId))
    .where(ofConnected);
  // A version's own row keeps its approval (ADR 0002); what withdrew it is recorded apart.
  const withdrawals = await tx
    .select({ version: approvalWithdrawals.versionId, at: approvalWithdrawals.withdrawnAt, outcome: approvalWithdrawals.outcome })
    .from(approvalWithdrawals)
    .innerJoin(ruleVersions, eq(ruleVersions.id, approvalWithdrawals.versionId))
    .innerJoin(rules, eq(rules.id, ruleVersions.ruleId))
    .where(ofConnected)
    .orderBy(approvalWithdrawals.id);
  const withdrawalsOf = Map.groupBy(withdrawals, (w) => w.version);
  const versionsOf = Map.groupBy(
    versions.map(({ id, approvedAt, ...v }) => {
      const last = withdrawalsOf.get(id)?.at(-1);
      return { ...v, approved: last ? last.outcome === "approved" : approvedAt !== null, approvalWithdrawn: last !== undefined };
    }),
    (v) => v.row,
  );
  // A withdrawal ends the takes of its version in the same transaction, so both carry the same time.
  const endedByWithdrawal = (take: (typeof takes)[number]) =>
    versions.some((v) => v.row === take.row && v.number === take.toVersion && withdrawalsOf.get(v.id)?.some((w) => w.at.getTime() === take.releasedAt!.getTime()));
  const takesOf = Map.groupBy(takes.filter((t) => t.releasedAt === null || endedByWithdrawal(t)), (t) => t.row);
  const lastMove = new Map(moves.map((m) => [m.row, m.to]));
  const productOf = new Map(connected.map((p) => [p.id, p]));
  return {
    rules: new Map(
      rows.map(({ row, number, productId }) => {
        const { prefix, passesOlder } = productOf.get(productId)!;
        return [formatRuleId(prefix, number), { versions: versionsOf.get(row) ?? [], archived: lastMove.get(row) === "archived", takes: takesOf.get(row) ?? [], passesOlder }];
      }),
    ),
    requireRule: connected.filter((p) => p.failsWithoutRule).map((p) => (p.restricted ? undefined : p.name)),
  };
}

const sameAddress = (a: string | null, b: string) => a?.toLowerCase() === b.toLowerCase();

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
  const rule = data.rules.get(id);
  if (!rule) return finding("Fails", "Rulark has no such Rule in a product connected to this repository.", false);
  if (version === undefined) return finding("Fails", `The Implements line gives no version, as in ${id} v1.`);
  const found = rule.versions.find((v) => v.number === version);
  if (!found) return finding("Fails", "The Rule has no such version.", false);
  if (rule.archived) return finding("Fails", "The Rule is archived.");
  if (!found.approved) {
    if (found.approvalWithdrawn) return finding("Fails", "The approval of this version was withdrawn.");
    if (found.withdrawnAt) return finding("Fails", "This version was withdrawn before anyone approved it.");
    if (found.replacedAt) return finding("Fails", "Another version replaced this one before anyone approved it.");
    return finding("Fails", "No person has approved this version. A person can approve it on the page of the Rule.");
  }
  const newest = Math.max(...rule.versions.filter((v) => v.approved).map((v) => v.number));
  if (newest === version) return finding("Passes", "Approved.");
  return finding(rule.passesOlder ? "Warning" : "Fails", `v${newest} is newer and approved too.`);
}

// rulesUrl: the address that the pages of the Rules start with, such as https://rulark.example/rules/.
export function judge(data: CheckData, pr: PullRequestToCheck, rulesUrl: string): CheckResult {
  const recorded = [...data.rules].flatMap(([id, rule]) => rule.takes.filter((t) => sameAddress(t.pullRequest, pr.url)).map((t) => ({ id, version: t.toVersion })));
  const named = new Map([...implementsLines(pr.description), ...recorded].map((n) => [`${n.id} v${n.version}`, n]));
  if (named.size === 0) {
    const names = data.requireRule.filter((name) => name !== undefined);
    const asking = data.requireRule.length === 0 ? undefined : `${names.join(" and ") || "A product connected to this repository"} ${names.length > 1 ? "ask" : "asks"} every pull request to name a Rule.`;
    return {
      conclusion: asking ? "failure" : "success",
      title: "This pull request names no Rule",
      summary: `It has no Implements line, and no agent recorded it for a Delta. ${asking ?? "Rulark does not read the code, so it cannot tell whether this change needs a Rule."}`,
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
