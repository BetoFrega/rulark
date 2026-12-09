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

export async function createRule(db: Db, input: NewRule): Promise<Rule> {
  const area = required(input.area, "area");
  const sentence = required(input.sentence, "sentence");
  const examples = (input.examples ?? []).map((e, i) => required(e, `example ${i + 1}`));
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

  const versions = await db
    .select()
    .from(ruleVersions)
    .where(eq(ruleVersions.ruleId, ruleNumber))
    .orderBy(asc(ruleVersions.number));
  const toVersion = (v: (typeof versions)[number]): RuleVersion => ({
    number: v.number,
    sentence: v.sentence,
    examples: v.examples,
    reason: v.reason,
    approvedAt: v.approvedAt,
    approvedBy: v.approvedBy,
  });
  const pending = versions.find((v) => v.approvedAt === null);
  const approved = versions.filter((v) => v.approvedAt !== null).at(-1);

  return {
    id: formatRuleId(rule.id),
    area: rule.area,
    status: pending ? "pending" : "approved",
    approved: approved ? toVersion(approved) : null,
    pending: pending ? toVersion(pending) : null,
  };
}

// Approves the Rule's pending version. Approval happens only in the web app (slice 1); no MCP tool calls this.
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

