import { sql } from "drizzle-orm";
import { check, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const rules = pgTable("rules", {
  id: serial("id").primaryKey(),
  area: text("area").notNull(),
  idempotencyKey: text("idempotency_key").unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const ruleVersions = pgTable(
  "rule_versions",
  {
    id: serial("id").primaryKey(),
    ruleId: integer("rule_id").notNull().references(() => rules.id),
    number: integer("number").notNull(),
    sentence: text("sentence").notNull(),
    examples: jsonb("examples").$type<string[]>().notNull().default([]),
    reason: text("reason"),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    approvedBy: text("approved_by"),
    withdrawnAt: timestamp("withdrawn_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("rule_versions_rule_number").on(t.ruleId, t.number),
    uniqueIndex("rule_versions_one_pending").on(t.ruleId).where(sql`${t.approvedAt} is null and ${t.withdrawnAt} is null`),
    check("rule_versions_sentence_not_blank", sql`btrim(${t.sentence}) <> ''`),
    // Who approved and when are recorded together (ADR 0002).
    check("rule_versions_approval_complete", sql`(${t.approvedAt} is null) = (${t.approvedBy} is null)`),
    check("rule_versions_approved_or_withdrawn", sql`${t.approvedAt} is null or ${t.withdrawnAt} is null`),
  ],
);

export * from "./auth-schema";
