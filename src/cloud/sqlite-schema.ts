// The tables of schema.ts in D1. Like them, they are in the shared migrations, so a hosted Rulark has them too, empty.
import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { now, time } from "../db/sqlite-columns";

export const waitlist = sqliteTable("cloud_waitlist", {
  githubId: text("github_id").primaryKey(),
  githubLogin: text("github_login").notNull(),
  githubEmail: text("github_email"),
  linkCode: text("link_code").notNull().unique(),
  joinedAt: now("joined_at"),
  broughtBy: text("brought_by"),
  counted: integer("counted", { mode: "boolean" }).default(false).notNull(),
  letInAt: time("let_in_at"),
}, (table) => [index("cloud_waitlist_brought_by_idx").on(table.broughtBy)]);

export const emails = sqliteTable("cloud_emails", {
  githubId: text("github_id").primaryKey(),
  confirmed: text("confirmed"),
  pending: text("pending"),
  tokenHash: text("token_hash"),
  sentAt: time("sent_at"),
  sentSince: time("sent_since"),
  sentCount: integer("sent_count").default(0).notNull(),
});

export const agreements = sqliteTable("cloud_agreements", {
  githubId: text("github_id").notNull(),
  version: integer("version").notNull(),
  agreedAt: now("agreed_at"),
}, (table) => [primaryKey({ columns: [table.githubId, table.version] })]);

export const termsNotices = sqliteTable("cloud_terms_notices", {
  githubId: text("github_id").notNull(),
  version: integer("version").notNull(),
  sentAt: now("sent_at"),
}, (table) => [primaryKey({ columns: [table.githubId, table.version] })]);
