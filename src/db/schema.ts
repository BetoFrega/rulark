import { integer, pgTable, primaryKey, serial, text, timestamp } from "drizzle-orm/pg-core";
import { users } from "./auth-schema";

// What the spaces share, in the schema public (ADR 0005): people, their sign-in, the spaces and who is in each one.

export const spaces = pgTable("spaces", {
  // The schema of the space is space_<id>.
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  // How many migrations of drizzle/space its schema has.
  migrations: integer("migrations").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const spaceMembers = pgTable(
  "space_members",
  {
    spaceId: integer("space_id").notNull().references(() => spaces.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.spaceId, t.userId] })],
);

// Every prefix that a product has or had, in any space. The database fills it when a product is saved.
export const spacePrefixes = pgTable("space_prefixes", {
  prefix: text("prefix").primaryKey(),
  spaceId: integer("space_id").references(() => spaces.id, { onDelete: "set null" }),
});

// The files of drizzle/space, which the database runs when a space is created. Each deploy writes them.
export const spaceMigrations = pgTable("space_migrations", {
  number: integer("number").primaryKey(),
  statements: text("statements").array().notNull(),
});

export * from "./auth-schema";
