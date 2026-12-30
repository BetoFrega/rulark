import { pullRequestAddress } from "./deltas";
import { takesOf } from "./marks";
import { InvalidRule, normalizeRuleId, prefixOf, RuleNotFound, type RuleRecord } from "./rules";
import type { Reach } from "./spaces";
import { implementsLines } from "./status-report";

export interface RuleBatchRequest {
  ids?: string[];
  // The address of a pull request, for the versions an agent recorded it as building.
  pullRequest?: string;
  // Its description, for the versions on its Implements lines.
  description?: string;
}

export interface NamedVersion {
  id: string;
  // null when an Implements line names the Rule without a version.
  version: number | null;
  approved: boolean;
}

export interface RuleBatch {
  // In the order asked for, then the ones the pull request names.
  records: RuleRecord[];
  // The versions the pull request names or builds; undefined when no pull request was given.
  named: NamedVersion[] | undefined;
  notFound: string[];
}

// The id as Rulark writes it, or undefined when the text is not one that a Rule can have.
function ruleId(text: string): string | undefined {
  try {
    return normalizeRuleId(text);
  } catch (error) {
    if (error instanceof InvalidRule || error instanceof RuleNotFound) return undefined;
    throw error;
  }
}

async function recordedBy(reach: Reach, address: string): Promise<RuleRecord[]> {
  const spaces = await reach.spaces.list();
  // A Rulark where nobody signs in has one space, which it does not list.
  const runs = spaces.length === 0 ? [reach.own] : spaces.map((s) => reach.in(s.id));
  return (await Promise.all(runs.map((run) => run((space) => space.listRuleRecordsOfPullRequest(address))))).flat();
}

export async function readRuleBatch(reach: Reach, { ids = [], pullRequest, description }: RuleBatchRequest): Promise<RuleBatch> {
  const fromPullRequest = pullRequest !== undefined || description !== undefined;
  if (ids.length === 0 && !fromPullRequest) throw new InvalidRule("Give the ids of the Rules, or a pull request by its address or description.");
  const address = pullRequest === undefined ? undefined : pullRequestAddress(pullRequest);
  const lines = implementsLines(description ?? "");
  const recorded = address === undefined ? [] : await recordedBy(reach, address);

  // A Rule whose take was released by hand is no longer what the pull request builds.
  const built = recorded.flatMap(({ rule, versions }) =>
    versions.filter((v) => takesOf(rule.takes, v).some((t) => t.pullRequest?.toLowerCase() === address!.toLowerCase())).map((v) => ({ id: rule.id, version: v.number })),
  );
  const wanted = [...new Set([...ids.map((id) => ruleId(id) ?? id.trim()), ...lines.map((l) => l.id), ...built.map((b) => b.id)])];
  const found = new Map(recorded.map((r) => [r.rule.id, r]));
  // Only texts that a Rule can have are looked up; the others are not found.
  const missing = wanted.filter((id) => !found.has(id) && ruleId(id) !== undefined);
  for (const [prefix, own] of Map.groupBy(missing, (id) => prefixOf(id)!)) {
    for (const record of await reach.at(prefix)((space) => space.getRuleRecords(own))) found.set(record.rule.id, record);
  }

  const named = [...new Map([...lines, ...built].map((n) => [`${n.id} ${n.version}`, n])).values()].map(({ id, version }) => ({
    id,
    version: version ?? null,
    approved: found.get(id)?.versions.some((v) => v.number === version && v.approvedAt !== null) ?? false,
  }));

  return {
    records: wanted.flatMap((id) => found.get(id) ?? []),
    named: fromPullRequest ? named : undefined,
    notFound: wanted.filter((id) => !found.has(id)),
  };
}
