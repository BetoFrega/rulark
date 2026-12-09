import { sql } from "drizzle-orm";
import { check, integer, jsonb, pgTable, serial, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

export const rules = pgTable("rules", {
  id: serial("id").primaryKey(),
  area: text("area").notNull(),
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
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("rule_versions_rule_number").on(t.ruleId, t.number),
    uniqueIndex("rule_versions_one_pending").on(t.ruleId).where(sql`${t.approvedAt} is null`),
    check("rule_versions_sentence_not_blank", sql`btrim(${t.sentence}) <> ''`),
  ],
);
