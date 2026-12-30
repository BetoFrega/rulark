// Tables that only Rulark Cloud reads and writes (ADR 0008). They are in the shared schema's migrations, so a hosted
// Rulark has them too, empty.
import { boolean, index, integer, pgTable, primaryKey, text, timestamp } from "drizzle-orm/pg-core";

// One row per GitHub account that asked to be let in (CLOUD-019). githubId is GitHub's numeric account id.
export const waitlist = pgTable("cloud_waitlist", {
  githubId: text("github_id").primaryKey(),
  githubLogin: text("github_login").notNull(),
  // The address GitHub says it verified, offered for the person to accept (CLOUD-029).
  githubEmail: text("github_email"),
  // What their link carries. It names them without naming their account.
  linkCode: text("link_code").notNull().unique(),
  joinedAt: timestamp("joined_at", { withTimezone: true }).defaultNow().notNull(),
  // Whose link they joined through, and whether that gave that person a point (CLOUD-022).
  broughtBy: text("brought_by"),
  counted: boolean("counted").default(false).notNull(),
  letInAt: timestamp("let_in_at", { withTimezone: true }),
  // The queue counts each person's points by it.
}, (table) => [index("cloud_waitlist_brought_by_idx").on(table.broughtBy)]);

// The address Rulark Cloud writes to (CLOUD-028 to 030), for a person signed in or waiting.
export const emails = pgTable("cloud_emails", {
  githubId: text("github_id").primaryKey(),
  confirmed: text("confirmed"),
  // Typed and sent a link, not opened yet.
  pending: text("pending"),
  tokenHash: text("token_hash"),
  sentAt: timestamp("sent_at", { withTimezone: true }),
  // Links sent in the 24 hours from sentSince.
  sentSince: timestamp("sent_since", { withTimezone: true }),
  sentCount: integer("sent_count").default(0).notNull(),
});

// Each version of the Terms of Service a person agreed to, and when (CLOUD-002, CLOUD-041).
export const agreements = pgTable("cloud_agreements", {
  githubId: text("github_id").notNull(),
  version: integer("version").notNull(),
  agreedAt: timestamp("agreed_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [primaryKey({ columns: [table.githubId, table.version] })]);

// Who was emailed about a version before it took effect (CLOUD-040).
export const termsNotices = pgTable("cloud_terms_notices", {
  githubId: text("github_id").notNull(),
  version: integer("version").notNull(),
  sentAt: timestamp("sent_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [primaryKey({ columns: [table.githubId, table.version] })]);
