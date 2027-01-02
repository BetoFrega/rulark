// The tables of one space, in the schema of that space (ADR 0005). src/core/spaces.ts opens it.
import { sql } from "drizzle-orm";
import { type AnyPgColumn, bigint, boolean, check, index, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

// Until when the approval of a version of the product can be withdrawn: until someone takes it to build, until it is Merged, or always.
export const withdrawalLimits = ["taken", "merged", "always"] as const;
export type WithdrawalLimit = (typeof withdrawalLimits)[number];

export const products = pgTable(
  "products",
  {
    id: serial("id").primaryKey(),
    name: text("name").notNull(),
    prefix: text("prefix").notNull().unique(),
    // Only the people included in it, and whoever administers the whole space, see it.
    restricted: boolean("restricted").notNull().default(false),
    withdrawUntil: text("withdraw_until", { enum: withdrawalLimits }).notNull().default("merged"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [check("products_name_not_blank", sql`btrim(${t.name}) <> ''`), check("products_prefix_letters", sql`${t.prefix} ~ '^[A-Z]{2,10}$'`), check("products_withdraw_until_known", sql`${t.withdrawUntil} in ('taken', 'merged', 'always')`)],
);

// The prefixes a product had before its current one. They stay reserved, so an old id never points to another product.
export const formerPrefixes = pgTable("former_prefixes", {
  prefix: text("prefix").primaryKey(),
  productId: integer("product_id").notNull().references(() => products.id),
});

// The GitHub repository whose CI sends the evidence for the marks of a product. One product has one, and several
// products can have the same one.
export const productRepositories = pgTable("product_repositories", {
  productId: integer("product_id").primaryKey().references(() => products.id),
  // owner/name, as a person typed it or as GitHub gave it with the latest evidence.
  name: text("name").notNull(),
  // GitHub's id, known from the first evidence accepted. From then on it decides, because someone else can take the name
  // after a rename.
  githubId: bigint("github_id", { mode: "number" }),
  connectedBy: text("connected_by").notNull(),
  connectedAt: timestamp("connected_at", { withTimezone: true }).notNull().defaultNow(),
});

// Most urgent first.
export const priorities = ["high", "normal", "low"] as const;

// What an agent declares of an action it does over MCP: the person asked for it, the agent chose it as a step of something the
// person asked for, or nothing the person asked for needed it.
export const requests = ["asked", "step", "unasked"] as const;

// How an action reached Rulark: a person in the web app, or their agent over MCP with what it declared. Null on what was recorded
// before Rulark kept this.
export const origins = ["web", ...requests] as const;
const origin = (column: string) => text(column, { enum: origins });

export const rules = pgTable(
  "rules",
  {
    // Only for the other tables, the evidence included. People and agents name a Rule by its product's prefix and its number.
    id: serial("id").primaryKey(),
    productId: integer("product_id").notNull().references(() => products.id),
    number: integer("number").notNull(),
    area: text("area").notNull(),
    priority: text("priority", { enum: priorities }).notNull().default("normal"),
    idempotencyKey: text("idempotency_key").unique(),
    // Who set the priority last; null when nobody did.
    priorityBy: text("priority_by"),
    priorityVia: origin("priority_via"),
    // The Rule this one derives from, named when it was created.
    derivedFrom: integer("derived_from").references((): AnyPgColumn => rules.id),
    // Who marked the Rule for refinement; null while it is not marked.
    refinementBy: text("refinement_by"),
    refinementVia: origin("refinement_via"),
    // Who raised the impact to high; only a person lowers it after that. Null while nobody did.
    impactRaisedBy: text("impact_raised_by"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("rules_product_number").on(t.productId, t.number), check("rules_priority_known", sql`${t.priority} in ('high', 'normal', 'low')`)],
);

export const ruleVersions = pgTable(
  "rule_versions",
  {
    id: serial("id").primaryKey(),
    ruleId: integer("rule_id").notNull().references(() => rules.id),
    number: integer("number").notNull(),
    sentence: text("sentence").notNull(),
    examples: jsonb("examples").$type<string[] | string>().notNull().default([]),
    reason: text("reason"),
    // Who wrote the text the version has now. An approval has no column here: only the web app approves.
    createdBy: text("created_by"),
    createdVia: origin("created_via"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedBy: text("approved_by"),
    changeReason: text("change_reason"),
    // Why the impact of this version is low. Null: it is high.
    lowImpactBecause: text("low_impact_because"),
    // How the low impact was set: "web" when a person lowered it, or what the agent that declared it said of its call.
    lowImpactVia: origin("low_impact_via"),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    withdrawnBy: text("withdrawn_by"),
    withdrawnReason: text("withdrawn_reason"),
    withdrawnVia: origin("withdrawn_via"),
    replacedAt: timestamp("replaced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("rule_versions_rule_number").on(t.ruleId, t.number),
    uniqueIndex("rule_versions_one_pending").on(t.ruleId).where(sql`${t.approvedAt} is null and ${t.withdrawnAt} is null and ${t.replacedAt} is null`),
    check("rule_versions_sentence_not_blank", sql`btrim(${t.sentence}) <> ''`),
    // Who approved and when are recorded together (ADR 0002).
    check("rule_versions_approval_complete", sql`(${t.approvedAt} is null) = (${t.approvedBy} is null)`),
    check("rule_versions_one_outcome", sql`num_nonnulls(${t.approvedAt}, ${t.withdrawnAt}, ${t.replacedAt}) <= 1`),
    check("rule_versions_withdrawal_complete", sql`num_nonnulls(${t.withdrawnAt}, ${t.withdrawnBy}, ${t.withdrawnReason}) in (0, 3)`),
  ],
);

// How a withdrawal of an approval ended: the version was approved again, its pending change was withdrawn, or a change took its
// place. newer_waiting: another version already waited, so it never waited.
export const withdrawalOutcomes = ["approved", "withdrawn", "replaced", "newer_waiting"] as const;

// A withdrawal of the approval of a version. The version's own row never changes (ADR 0002), so what happens to it afterwards is
// recorded here. While outcome is null the version waits for approval again.
export const approvalWithdrawals = pgTable(
  "approval_withdrawals",
  {
    id: serial("id").primaryKey(),
    versionId: integer("version_id").notNull().references(() => ruleVersions.id),
    withdrawnBy: text("withdrawn_by").notNull(),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }).notNull().defaultNow(),
    reason: text("reason").notNull(),
    outcome: text("outcome", { enum: withdrawalOutcomes }),
    outcomeAt: timestamp("outcome_at", { withTimezone: true }),
    // Who approved it again or withdrew the pending change; outcomeReason says why it was withdrawn.
    outcomeBy: text("outcome_by"),
    outcomeVia: origin("outcome_via"),
    outcomeReason: text("outcome_reason"),
  },
  (t) => [
    index("approval_withdrawals_version").on(t.versionId),
    uniqueIndex("approval_withdrawals_one_waiting").on(t.versionId).where(sql`${t.outcome} is null`),
    check("approval_withdrawals_outcome_known", sql`${t.outcome} in ('approved', 'withdrawn', 'replaced', 'newer_waiting')`),
    check("approval_withdrawals_outcome_dated", sql`(${t.outcome} is null) = (${t.outcomeAt} is null)`),
  ],
);

export const versionQuestions = pgTable(
  "version_questions",
  {
    id: serial("id").primaryKey(),
    versionId: integer("version_id").notNull().references(() => ruleVersions.id),
    reason: text("reason").notNull(),
    askedBy: text("asked_by").notNull(),
    askedVia: origin("asked_via"),
    askedAt: timestamp("asked_at", { withTimezone: true }).notNull().defaultNow(),
    answer: text("answer"),
    answeredBy: text("answered_by"),
    answeredVia: origin("answered_via"),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
  },
  (t) => [
    index("version_questions_version").on(t.versionId),
    check("version_questions_answer_complete", sql`num_nonnulls(${t.answer}, ${t.answeredBy}, ${t.answeredAt}) in (0, 3)`),
  ],
);

export const places = ["active", "icebox", "archived"] as const;

// Append-only. A Rule is where its latest move put it, and active before any move.
export const ruleMoves = pgTable(
  "rule_moves",
  {
    id: serial("id").primaryKey(),
    ruleId: integer("rule_id").notNull().references(() => rules.id),
    to: text("to", { enum: places }).notNull(),
    reason: text("reason").notNull(),
    movedBy: text("moved_by").notNull(),
    movedVia: origin("moved_via"),
    movedAt: timestamp("moved_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("rule_moves_rule").on(t.ruleId)],
);

// One row each time someone takes a Delta; fromVersion is null for a Delta that starts from nothing.
export const deltaTakes = pgTable(
  "delta_takes",
  {
    id: serial("id").primaryKey(),
    ruleId: integer("rule_id").notNull().references(() => rules.id),
    fromVersion: integer("from_version"),
    toVersion: integer("to_version").notNull(),
    takenBy: text("taken_by").notNull(),
    takenVia: origin("taken_via"),
    takenAt: timestamp("taken_at", { withTimezone: true }).notNull().defaultNow(),
    releasedBy: text("released_by"),
    releasedVia: origin("released_via"),
    releasedAt: timestamp("released_at", { withTimezone: true }),
    releaseReason: text("release_reason"),
    // The address of the pull request that builds the Delta.
    pullRequest: text("pull_request"),
    pullRequestBy: text("pull_request_by"),
    pullRequestVia: origin("pull_request_via"),
  },
  (t) => [
    index("delta_takes_rule").on(t.ruleId),
    uniqueIndex("delta_takes_one_holder").on(t.ruleId, t.toVersion).where(sql`${t.releasedAt} is null`),
    check("delta_takes_release_complete", sql`num_nonnulls(${t.releasedAt}, ${t.releasedBy}, ${t.releaseReason}) in (0, 3)`),
  ],
);

// rule: the id of its row in rules.
export type RuleVersionRef = { rule: number; version: number };

export type StatusEvidence =
  // Every pull request merged into main.
  | { kind: "pull_requests"; pullRequests: { number: number; mergedAt: string; implements: RuleVersionRef[] }[] }
  // The latest successful production deployment, with the merged pull requests whose code it has.
  | { kind: "deployment"; pullRequests: number[] }
  // Each version the tests of a CI run name.
  | { kind: "tests"; versions: (RuleVersionRef & { passed: boolean })[] };

// Append-only: what the CI of each connected repository sent (ADR 0004). The latest row of a product,
// its repository and a kind counts.
export const statusEvidence = pgTable(
  "status_evidence",
  {
    id: serial("id").primaryKey(),
    // The product that the workflow named. Null only in old rows whose repository no connection held by GitHub's id when a
    // migration filled the others in; no product counts them.
    productId: integer("product_id").references(() => products.id),
    repositoryId: bigint("repository_id", { mode: "number" }).notNull(),
    // owner/name when the evidence was sent; the id above survives a rename.
    repository: text("repository").notNull(),
    // The GitHub Actions run that sent it.
    runId: bigint("run_id", { mode: "number" }).notNull(),
    kind: text("kind", { enum: ["pull_requests", "deployment", "tests"] }).notNull(),
    // GitHub's id of the deployment or CI run, so evidence that arrives late does not count over newer evidence. 0 for pull requests.
    sequence: bigint("sequence", { mode: "number" }).notNull(),
    content: jsonb("content").$type<StatusEvidence>().notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("status_evidence_latest").on(t.repositoryId, t.kind, t.sequence, t.id)],
);
