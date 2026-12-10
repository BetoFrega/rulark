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

export interface RuleChange {
  sentence?: string;
  examples?: string[];
  reason?: string;
}

// What changed from one version to another. Examples compare as text: an example
// whose wording changed shows as one removed and one added.
export interface Delta {
  sentence: { from: string; to: string } | null;
  examples: { removed: string[]; added: string[] };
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

export async function getRule(db: Db, id: string): Promise<Rule> {
  const ruleNumber = parseRuleId(id);
  const [rule] = await db.select().from(rules).where(eq(rules.id, ruleNumber));
  if (!rule) throw new RuleNotFound(id);

  const versions = await versionsOf(db, ruleNumber);
  const pending = versions.find((v) => v.approvedAt === null) ?? null;
  const approved = versions.filter((v) => v.approvedAt !== null).at(-1) ?? null;
  return { id: formatRuleId(rule.id), area: rule.area, status: pending ? "pending" : "approved", approved, pending };
}

// Oldest first.
async function versionsOf(db: Db, ruleNumber: number): Promise<RuleVersion[]> {
  return db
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
}

// Fields left out keep their current value; empty examples or reason clear them. On an approved Rule this
// creates a pending version and readers keep the approved one; an existing pending version is replaced.
export async function changeRule(db: Db, id: string, change: RuleChange): Promise<Rule> {
  const rule = await getRule(db, id);
  const current = (rule.pending ?? rule.approved)!;
  const next = {
    sentence: change.sentence === undefined ? current.sentence : required(change.sentence, "sentence"),
    examples: change.examples === undefined ? current.examples : requiredExamples(change.examples),
    reason: change.reason === undefined ? current.reason : change.reason.trim() || null,
  };
  if (rule.approved && isEmpty(delta(rule.approved, { ...rule.approved, ...next }))) {
    throw new InvalidRule(`This change matches the approved version of ${rule.id}, so there is nothing to change.`);
  }

  const ruleNumber = parseRuleId(rule.id);
  if (rule.pending) {
    await db
      .update(ruleVersions)
      .set(next)
      .where(and(eq(ruleVersions.ruleId, ruleNumber), isNull(ruleVersions.approvedAt)));
  } else {
    await db.insert(ruleVersions).values({ ruleId: ruleNumber, number: rule.approved!.number + 1, ...next });
  }
  return getRule(db, rule.id);
}

export function delta(from: RuleVersion, to: RuleVersion): Delta {
  return {
    sentence: from.sentence === to.sentence ? null : { from: from.sentence, to: to.sentence },
    examples: {
      removed: from.examples.filter((e) => !to.examples.includes(e)),
      added: to.examples.filter((e) => !from.examples.includes(e)),
    },
    reason: from.reason === to.reason ? null : { from: from.reason, to: to.reason },
  };
}

function isEmpty(d: Delta): boolean {
  return !d.sentence && !d.reason && d.examples.removed.length === 0 && d.examples.added.length === 0;
}

// Newest first.
export async function approvedHistory(db: Db, id: string): Promise<ApprovedVersion[]> {
  const rule = await getRule(db, id);
  const approved = (await versionsOf(db, parseRuleId(rule.id))).filter((v) => v.approvedAt !== null);
  return approved.map((version, i) => ({ version, delta: i === 0 ? null : delta(approved[i - 1]!, version) })).reverse();
}

// Approval happens only in the web app (slice 1); no MCP tool calls this.
export async function approveRule(db: Db, id: string, approvedBy: string): Promise<Rule> {
  const ruleNumber = parseRuleId(id);
  const by = required(approvedBy, "approver");
  const approved = await db
    .update(ruleVersions)
    .set({ approvedAt: sql`now()`, approvedBy: by })
    .where(and(eq(ruleVersions.ruleId, ruleNumber), isNull(ruleVersions.approvedAt)))
    .returning({ id: ruleVersions.id });
  const rule = await getRule(db, id);
  if (approved.length === 0) throw new NothingToApprove(rule.id);
  return rule;
}

export async function listAreas(db: Db): Promise<string[]> {
  const rows = await db.selectDistinct({ area: rules.area }).from(rules).orderBy(asc(rules.area));
  return rows.map((r) => r.area);
}

export async function listRules(db: Db, filter: { area?: string } = {}): Promise<RuleSummary[]> {
  // The sentence shown is the pending one when it exists, otherwise the latest approved one.
  const rows = await db
    .select({
      id: rules.id,
      area: rules.area,
      sentence: ruleVersions.sentence,
      pending: sql<boolean>`${ruleVersions.approvedAt} is null`,
    })
    .from(rules)
    .innerJoin(
      ruleVersions,
      and(
        eq(ruleVersions.ruleId, rules.id),
        eq(
          ruleVersions.number,
          sql`(select max(v.number) from ${ruleVersions} v where v.rule_id = ${rules.id})`,
        ),
      ),
    )
    .where(filter.area ? eq(rules.area, filter.area) : undefined)
    .orderBy(asc(rules.id));
  return rows.map((r) => ({
    id: formatRuleId(r.id),
    area: r.area,
    sentence: r.sentence,
    status: r.pending ? "pending" : "approved",
  }));
}

