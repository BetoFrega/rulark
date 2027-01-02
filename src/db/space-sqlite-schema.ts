// The tables of one space in the SQLite database of its Durable Object (ADR 0010). They say what space-schema.ts says for
// PostgreSQL, which is what runs today, plus who is in the space, their roles and its invites, which schema.ts keeps for every
// space at once: test/sqlite-schemas.node-test.ts keeps them alike. Times are milliseconds.
import { sql } from "drizzle-orm";
import { type AnySQLiteColumn, check, foreignKey, index, integer, primaryKey, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { roles } from "../core/roles";
import { origins, places, priorities, type StatusEvidence, withdrawalLimits, withdrawalOutcomes } from "./space-schema";
import { id, now, time } from "./sqlite-columns";

export { origins, places, priorities, requests, type StatusEvidence, type WithdrawalLimit, withdrawalLimits, withdrawalOutcomes } from "./space-schema";

const origin = (column: string) => text(column, { enum: origins });

export const products = sqliteTable(
  "products",
  {
    id: id(),
    name: text("name").notNull(),
    prefix: text("prefix").notNull().unique(),
    restricted: integer("restricted", { mode: "boolean" }).notNull().default(false),
    withdrawUntil: text("withdraw_until", { enum: withdrawalLimits }).notNull().default("merged"),
    createdAt: now("created_at"),
  },
  (t) => [
    check("products_name_not_blank", sql`trim(${t.name}) <> ''`),
    check("products_prefix_letters", sql`length(${t.prefix}) between 2 and 10 and ${t.prefix} not glob '*[^A-Z]*'`),
    check("products_withdraw_until_known", sql`${t.withdrawUntil} in ('taken', 'merged', 'always')`),
  ],
);

export const formerPrefixes = sqliteTable("former_prefixes", {
  prefix: text("prefix").primaryKey(),
  productId: integer("product_id").notNull().references(() => products.id),
});

export const productRepositories = sqliteTable("product_repositories", {
  productId: integer("product_id").primaryKey().references(() => products.id),
  name: text("name").notNull(),
  githubId: integer("github_id"),
  connectedBy: text("connected_by").notNull(),
  connectedAt: now("connected_at"),
});

export const rules = sqliteTable(
  "rules",
  {
    id: id(),
    productId: integer("product_id").notNull().references(() => products.id),
    number: integer("number").notNull(),
    area: text("area").notNull(),
    priority: text("priority", { enum: priorities }).notNull().default("normal"),
    idempotencyKey: text("idempotency_key").unique(),
    priorityBy: text("priority_by"),
    priorityVia: origin("priority_via"),
    // The Rule this one derives from, named when it was created.
    derivedFrom: integer("derived_from").references((): AnySQLiteColumn => rules.id),
    refinementBy: text("refinement_by"),
    refinementVia: origin("refinement_via"),
    // Who raised the impact to high; only a person lowers it after that. Null while nobody did.
    impactRaisedBy: text("impact_raised_by"),
    createdAt: now("created_at"),
  },
  (t) => [uniqueIndex("rules_product_number").on(t.productId, t.number), check("rules_priority_known", sql`${t.priority} in ('high', 'normal', 'low')`)],
);

export const ruleVersions = sqliteTable(
  "rule_versions",
  {
    id: id(),
    ruleId: integer("rule_id").notNull().references(() => rules.id),
    number: integer("number").notNull(),
    sentence: text("sentence").notNull(),
    examples: text("examples", { mode: "json" }).$type<string[] | string>().notNull().default([]),
    reason: text("reason"),
    createdBy: text("created_by"),
    createdVia: origin("created_via"),
    approvedAt: time("approved_at"),
    approvedBy: text("approved_by"),
    changeReason: text("change_reason"),
    // Why the impact of this version is low. Null: it is high.
    lowImpactBecause: text("low_impact_because"),
    // How the low impact was set: "web" when a person lowered it, or what the agent that declared it said of its call.
    lowImpactVia: origin("low_impact_via"),
    withdrawnAt: time("withdrawn_at"),
    withdrawnBy: text("withdrawn_by"),
    withdrawnReason: text("withdrawn_reason"),
    withdrawnVia: origin("withdrawn_via"),
    replacedAt: time("replaced_at"),
    createdAt: now("created_at"),
  },
  (t) => [
    uniqueIndex("rule_versions_rule_number").on(t.ruleId, t.number),
    uniqueIndex("rule_versions_one_pending").on(t.ruleId).where(sql`approved_at is null and withdrawn_at is null and replaced_at is null`),
    check("rule_versions_sentence_not_blank", sql`trim(${t.sentence}) <> ''`),
    check("rule_versions_approval_complete", sql`(${t.approvedAt} is null) = (${t.approvedBy} is null)`),
    check("rule_versions_one_outcome", sql`(${t.approvedAt} is not null) + (${t.withdrawnAt} is not null) + (${t.replacedAt} is not null) <= 1`),
    check("rule_versions_withdrawal_complete", sql`(${t.withdrawnAt} is not null) + (${t.withdrawnBy} is not null) + (${t.withdrawnReason} is not null) in (0, 3)`),
  ],
);

export const approvalWithdrawals = sqliteTable(
  "approval_withdrawals",
  {
    id: id(),
    versionId: integer("version_id").notNull().references(() => ruleVersions.id),
    withdrawnBy: text("withdrawn_by").notNull(),
    withdrawnAt: now("withdrawn_at"),
    reason: text("reason").notNull(),
    outcome: text("outcome", { enum: withdrawalOutcomes }),
    outcomeAt: time("outcome_at"),
    outcomeBy: text("outcome_by"),
    outcomeVia: origin("outcome_via"),
    outcomeReason: text("outcome_reason"),
  },
  (t) => [
    index("approval_withdrawals_version").on(t.versionId),
    uniqueIndex("approval_withdrawals_one_waiting").on(t.versionId).where(sql`outcome is null`),
    check("approval_withdrawals_outcome_known", sql`${t.outcome} in ('approved', 'withdrawn', 'replaced', 'newer_waiting')`),
    check("approval_withdrawals_outcome_dated", sql`(${t.outcome} is null) = (${t.outcomeAt} is null)`),
  ],
);

export const versionQuestions = sqliteTable(
  "version_questions",
  {
    id: id(),
    versionId: integer("version_id").notNull().references(() => ruleVersions.id),
    reason: text("reason").notNull(),
    askedBy: text("asked_by").notNull(),
    askedVia: origin("asked_via"),
    askedAt: now("asked_at"),
    answer: text("answer"),
    answeredBy: text("answered_by"),
    answeredVia: origin("answered_via"),
    answeredAt: time("answered_at"),
  },
  (t) => [
    index("version_questions_version").on(t.versionId),
    check("version_questions_answer_complete", sql`(${t.answer} is not null) + (${t.answeredBy} is not null) + (${t.answeredAt} is not null) in (0, 3)`),
  ],
);

export const ruleMoves = sqliteTable(
  "rule_moves",
  {
    id: id(),
    ruleId: integer("rule_id").notNull().references(() => rules.id),
    to: text("to", { enum: places }).notNull(),
    reason: text("reason").notNull(),
    movedBy: text("moved_by").notNull(),
    movedVia: origin("moved_via"),
    movedAt: now("moved_at"),
  },
  (t) => [index("rule_moves_rule").on(t.ruleId)],
);

export const deltaTakes = sqliteTable(
  "delta_takes",
  {
    id: id(),
    ruleId: integer("rule_id").notNull().references(() => rules.id),
    fromVersion: integer("from_version"),
    toVersion: integer("to_version").notNull(),
    takenBy: text("taken_by").notNull(),
    takenVia: origin("taken_via"),
    takenAt: now("taken_at"),
    releasedBy: text("released_by"),
    releasedVia: origin("released_via"),
    releasedAt: time("released_at"),
    releaseReason: text("release_reason"),
    pullRequest: text("pull_request"),
    pullRequestBy: text("pull_request_by"),
    pullRequestVia: origin("pull_request_via"),
  },
  (t) => [
    index("delta_takes_rule").on(t.ruleId),
    uniqueIndex("delta_takes_one_holder").on(t.ruleId, t.toVersion).where(sql`released_at is null`),
    check("delta_takes_release_complete", sql`(${t.releasedAt} is not null) + (${t.releasedBy} is not null) + (${t.releaseReason} is not null) in (0, 3)`),
  ],
);

export const statusEvidence = sqliteTable(
  "status_evidence",
  {
    id: id(),
    productId: integer("product_id").references(() => products.id),
    repositoryId: integer("repository_id").notNull(),
    repository: text("repository").notNull(),
    runId: integer("run_id").notNull(),
    kind: text("kind", { enum: ["pull_requests", "deployment", "tests"] }).notNull(),
    sequence: integer("sequence").notNull(),
    content: text("content", { mode: "json" }).$type<StatusEvidence>().notNull(),
    receivedAt: now("received_at"),
  },
  (t) => [index("status_evidence_latest").on(t.repositoryId, t.kind, t.sequence, t.id)],
);

export const spaceMembers = sqliteTable(
  "space_members",
  {
    userId: text("user_id").notNull(),
    whole: integer("whole", { mode: "boolean" }).notNull().default(true),
    joinedAt: now("joined_at"),
  },
  (t) => [primaryKey({ columns: [t.userId] })],
);

export const productMembers = sqliteTable(
  "product_members",
  {
    userId: text("user_id").notNull(),
    productId: integer("product_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.productId] }),
    foreignKey({ name: "product_members_member_fk", columns: [t.userId], foreignColumns: [spaceMembers.userId] }).onDelete("cascade"),
  ],
);

export const productRoles = sqliteTable(
  "product_roles",
  {
    userId: text("user_id").notNull(),
    productId: integer("product_id").notNull(),
    role: text("role", { enum: roles }).notNull(),
    givenBy: text("given_by").notNull(),
    givenAt: now("given_at"),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.productId, t.role] }),
    foreignKey({ name: "product_roles_member_fk", columns: [t.userId, t.productId], foreignColumns: [productMembers.userId, productMembers.productId] }).onDelete("cascade"),
    check("product_roles_role", sql`${t.role} in ('writes', 'approves', 'builds', 'administers')`),
  ],
);

export const spaceRoles = sqliteTable(
  "space_roles",
  {
    userId: text("user_id").notNull(),
    role: text("role", { enum: roles }).notNull(),
    givenBy: text("given_by"),
    givenAt: now("given_at"),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.role] }),
    foreignKey({ name: "space_roles_member_fk", columns: [t.userId], foreignColumns: [spaceMembers.userId] }).onDelete("cascade"),
    check("space_roles_role", sql`${t.role} in ('writes', 'approves', 'builds', 'administers')`),
  ],
);

export const spaceInvites = sqliteTable("space_invites", {
  id: id(),
  tokenHash: text("token_hash").notNull().unique(),
  roles: text("roles", { mode: "json" }).$type<(typeof roles)[number][]>().notNull(),
  productIds: text("product_ids", { mode: "json" }).$type<number[]>(),
  email: text("email"),
  invitedBy: text("invited_by").notNull(),
  madeAt: now("made_at"),
  closedAt: time("closed_at"),
});
