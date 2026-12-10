import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { rules, ruleVersions } from "../db/schema";

export const ruleStatuses = ["pending", "approved"] as const;
export type RuleStatus = (typeof ruleStatuses)[number];

export interface RuleVersion {
  number: number;
  sentence: string;
  examples: string[];
  reason: string | null;
  approvedAt: Date | null;
  approvedBy: string | null;
}

export interface Rule {
  id: string;
  area: string;
  status: RuleStatus;
  approved: RuleVersion | null;
  pending: RuleVersion | null;
}

export interface RuleSummary {
  id: string;
  area: string;
  sentence: string;
  status: RuleStatus;
}

export interface NewRule {
  area: string;
  sentence: string;
  examples?: string[];
  reason?: string;
}

export type RuleChange = Partial<Omit<NewRule, "area">>;

export type VersionContent = Pick<RuleVersion, "sentence" | "examples" | "reason">;

// What changed from one version to another; null where a field is unchanged. Examples are an
// ordered list (ADR 0002), so a reorder is a change too.
export interface Delta {
  sentence: { from: string; to: string } | null;
  examples: { from: string[]; to: string[] } | null;
  reason: { from: string | null; to: string | null } | null;
}

export interface ApprovedVersion {
  version: RuleVersion;
  // From the approved version before it; null for the first.
  delta: Delta | null;
}

export class InvalidRule extends Error {}
export class RuleNotFound extends Error {
  constructor(id: string) {
    super(`${id} does not exist`);
  }
}
export class PendingChanged extends Error {
  constructor(readonly ruleId: string) {
    super(`The pending version of ${ruleId} changed after it was reviewed`);
  }
}
export class NothingToApprove extends Error {
  constructor(readonly ruleId: string) {
    super(`${ruleId} has no pending version to approve`);
  }
}

export function formatRuleId(n: number): string {
  return `RULE-${String(n).padStart(3, "0")}`;
}

// Rule numbers are PostgreSQL integer keys; a larger number cannot name a Rule.
const MAX_RULE_NUMBER = 2_147_483_647;

function parseRuleId(id: string): number {
  const match = /^RULE-(\d+)$/i.exec(id.trim());
  if (!match) throw new InvalidRule(`${id} is not a Rule id. Rule ids look like RULE-001; list_rules shows existing ids.`);
  const n = Number(match[1]);
  if (n > MAX_RULE_NUMBER) throw new RuleNotFound(id);
  return n;
}

function required(value: string, field: string): string {
  const trimmed = value.trim();
  if (!trimmed) throw new InvalidRule(`${field} must not be blank`);
  return trimmed;
}

function requiredExamples(examples: string[]): string[] {
  return examples.map((e, i) => required(e, `example ${i + 1}`));
}

export async function createRule(db: Db, input: NewRule): Promise<Rule> {
  const area = required(input.area, "area");
  const sentence = required(input.sentence, "sentence");
  const examples = requiredExamples(input.examples ?? []);
  const reason = input.reason?.trim() || null;

  const ruleNumber = await db.transaction(async (tx) => {
    const [rule] = await tx.insert(rules).values({ area }).returning({ id: rules.id });
    await tx.insert(ruleVersions).values({ ruleId: rule!.id, number: 1, sentence, examples, reason });
    return rule!.id;
  });
  return getRule(db, formatRuleId(ruleNumber));
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

// Reads a Rule and all its versions. With lock, the Rule's row stays locked until the transaction ends, so
// changes and approvals of one Rule run one at a time.
async function load(q: Db | Tx, id: string, { lock = false } = {}): Promise<{ rule: Rule; versions: RuleVersion[] }> {
  const ruleNumber = parseRuleId(id);
  const query = q.select().from(rules).where(eq(rules.id, ruleNumber));
  const [row] = lock ? await query.for("update") : await query;
  if (!row) throw new RuleNotFound(id);

  const versions = await q
    .select({
      number: ruleVersions.number,
      sentence: ruleVersions.sentence,
      examples: ruleVersions.examples,
      reason: ruleVersions.reason,
      approvedAt: ruleVersions.approvedAt,
      approvedBy: ruleVersions.approvedBy,
    })
    .from(ruleVersions)
    .where(eq(ruleVersions.ruleId, ruleNumber))
    .orderBy(asc(ruleVersions.number));
  const pending = versions.find((v) => v.approvedAt === null) ?? null;
  const approved = versions.filter((v) => v.approvedAt !== null).at(-1) ?? null;
  return { rule: { id: formatRuleId(row.id), area: row.area, status: pending ? "pending" : "approved", approved, pending }, versions };
}

export async function getRule(db: Db, id: string): Promise<Rule> {
  return (await load(db, id)).rule;
}

// The history lists approved versions newest first.
export async function getRuleWithHistory(db: Db, id: string): Promise<{ rule: Rule; history: ApprovedVersion[] }> {
  const { rule, versions } = await load(db, id);
  const approved = versions.filter((v) => v.approvedAt !== null);
  const history = approved.map((version, i) => ({ version, delta: i === 0 ? null : delta(approved[i - 1]!, version) }));
  return { rule, history: history.reverse() };
}

export function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((e, i) => e === b[i]);
}

function sameContent(a: VersionContent, b: VersionContent): boolean {
  return a.sentence === b.sentence && a.reason === b.reason && sameList(a.examples, b.examples);
}

// Fields left out keep their current value; empty examples or reason clear them. On an approved Rule this
// creates a pending version and readers keep the approved one; an existing pending version is replaced.
export async function changeRule(db: Db, id: string, change: RuleChange): Promise<Rule> {
  return db.transaction(async (tx) => {
    const { rule } = await load(tx, id, { lock: true });
    const current = (rule.pending ?? rule.approved)!;
    const next = {
      sentence: change.sentence === undefined ? current.sentence : required(change.sentence, "sentence"),
      examples: change.examples === undefined ? current.examples : requiredExamples(change.examples),
      reason: change.reason === undefined ? current.reason : change.reason.trim() || null,
    };
    if (rule.approved && sameContent(rule.approved, next)) {
      throw new InvalidRule(
        rule.pending
          ? `This change matches the approved version of ${rule.id}. The pending v${rule.pending.number} stays until a person approves it in the Rulark web app; change it again to replace it.`
          : `This change matches the approved version of ${rule.id}, so there is nothing to change.`,
      );
    }

    const ruleNumber = parseRuleId(rule.id);
    if (rule.pending) {
      await tx
        .update(ruleVersions)
        .set(next)
        .where(and(eq(ruleVersions.ruleId, ruleNumber), isNull(ruleVersions.approvedAt)));
    } else {
      await tx.insert(ruleVersions).values({ ruleId: ruleNumber, number: rule.approved!.number + 1, ...next });
    }
    return (await load(tx, rule.id)).rule;
  });
}

export function delta(from: VersionContent, to: VersionContent): Delta {
  return {
    sentence: from.sentence === to.sentence ? null : { from: from.sentence, to: to.sentence },
    examples: sameList(from.examples, to.examples) ? null : { from: from.examples, to: to.examples },
    reason: from.reason === to.reason ? null : { from: from.reason, to: to.reason },
  };
}

// Approval happens only in the web app (slice 1); no MCP tool calls this. The approver passes the content
// they reviewed, so a pending version replaced after they opened it is not approved in their name.
export async function approveRule(db: Db, id: string, { by, reviewed }: { by: string; reviewed: VersionContent | undefined }): Promise<Rule> {
  const approver = required(by, "approver");
  return db.transaction(async (tx) => {
    const { rule } = await load(tx, id, { lock: true });
    if (!rule.pending) throw new NothingToApprove(rule.id);
    if (!reviewed || !sameContent(rule.pending, reviewed)) throw new PendingChanged(rule.id);
    await tx
      .update(ruleVersions)
      .set({ approvedAt: sql`now()`, approvedBy: approver })
      .where(and(eq(ruleVersions.ruleId, parseRuleId(rule.id)), isNull(ruleVersions.approvedAt)));
    return (await load(tx, rule.id)).rule;
  });
}

export async function listAreas(db: Db): Promise<string[]> {
  const rows = await db.selectDistinct({ area: rules.area }).from(rules).orderBy(asc(rules.area));
  return rows.map((r) => r.area);
}

export async function listRules(db: Db, filter: { area?: string } = {}): Promise<RuleSummary[]> {
  // Readers get the rule in effect: the latest approved sentence, or the pending one for a Rule never approved.
  // "rules"."id" is written out: Drizzle renders ${rules.id} as a bare "id" here, which would bind to v.id.
  const rows = await db
    .select({
      id: rules.id,
      area: rules.area,
      sentence: sql<string>`coalesce(
        (select v.sentence from ${ruleVersions} v where v.rule_id = "rules"."id" and v.approved_at is not null order by v.number desc limit 1),
        (select v.sentence from ${ruleVersions} v where v.rule_id = "rules"."id" and v.approved_at is null))`,
      pending: sql<boolean>`exists (select 1 from ${ruleVersions} v where v.rule_id = "rules"."id" and v.approved_at is null)`,
    })
    .from(rules)
    .where(filter.area ? eq(rules.area, filter.area) : undefined)
    .orderBy(asc(rules.id));
  return rows.map((r) => ({
    id: formatRuleId(r.id),
    area: r.area,
    sentence: r.sentence,
    status: r.pending ? "pending" : "approved",
  }));
}
