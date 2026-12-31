import { sql } from "drizzle-orm";
import { bigint, boolean, check, foreignKey, index, integer, pgTable, primaryKey, serial, text, timestamp } from "drizzle-orm/pg-core";
import { roles } from "../core/roles";
import { oauthClients, users } from "./auth-schema";

// What the spaces share, in the schema public (ADR 0005): people, their sign-in, the spaces and who is in each one.

export const spaces = pgTable("spaces", {
  // The schema of the space is space_<id>.
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  // How many migrations of drizzle/space its schema has.
  migrations: integer("migrations").notNull().default(0),
  // The key that encrypts the text of the space, itself encrypted by the master key; null until a Rulark with the master key opens the space (ADR 0006).
  textKey: text("text_key"),
  // Set by the operator: nobody reads or changes anything in the space until it is null again (src/core/blocks.ts).
  blockedAt: timestamp("blocked_at", { withTimezone: true }),
  // When the space is due to be erased: rulark_erase_space refuses any other.
  deletesAt: timestamp("deletes_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  // The last cancellation of a scheduled deletion (src/core/deletion.ts).
  deletionCanceledBy: text("deletion_canceled_by"),
  deletionCanceledAt: timestamp("deletion_canceled_at", { withTimezone: true }),
});

// The links that confirm the deletion of a space. Each one works once, for an hour, for the person who asked.
export const spaceDeletionLinks = pgTable("space_deletion_links", {
  // The SHA-256 of the token in the link.
  tokenHash: text("token_hash").primaryKey(),
  spaceId: integer("space_id").notNull().references(() => spaces.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind", { enum: ["schedule", "now"] }).notNull(),
  madeAt: timestamp("made_at", { withTimezone: true }).notNull().defaultNow(),
});

export const spaceMembers = pgTable(
  "space_members",
  {
    spaceId: integer("space_id").notNull().references(() => spaces.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    // false: the person reaches only the products in product_members, and has no role on the space.
    whole: boolean("whole").notNull().default(true),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.spaceId, t.userId] })],
);

// The products a person was included in: the only ones for who is not in the whole space, and restricted ones for who is.
// productId: a row of the space's own schema, so no foreign key reaches it (ADR 0005).
export const productMembers = pgTable(
  "product_members",
  {
    spaceId: integer("space_id").notNull(),
    userId: text("user_id").notNull(),
    productId: integer("product_id").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.spaceId, t.userId, t.productId] }),
    foreignKey({ name: "product_members_member_fk", columns: [t.spaceId, t.userId], foreignColumns: [spaceMembers.spaceId, spaceMembers.userId] }).onDelete("cascade"),
  ],
);

// The roles that hold for one product only.
export const productRoles = pgTable(
  "product_roles",
  {
    spaceId: integer("space_id").notNull(),
    userId: text("user_id").notNull(),
    productId: integer("product_id").notNull(),
    role: text("role", { enum: roles }).notNull(),
    givenBy: text("given_by").notNull(),
    givenAt: timestamp("given_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.spaceId, t.userId, t.productId, t.role] }),
    foreignKey({
      name: "product_roles_member_fk",
      columns: [t.spaceId, t.userId, t.productId],
      foreignColumns: [productMembers.spaceId, productMembers.userId, productMembers.productId],
    }).onDelete("cascade"),
    check("product_roles_role", sql`${t.role} in ('writes', 'approves', 'builds', 'administers')`),
  ],
);

// The roles a member has. givenBy is null for the ones from before roles existed, when every member could do everything.
export const spaceRoles = pgTable(
  "space_roles",
  {
    spaceId: integer("space_id").notNull(),
    userId: text("user_id").notNull(),
    role: text("role", { enum: roles }).notNull(),
    givenBy: text("given_by"),
    givenAt: timestamp("given_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.spaceId, t.userId, t.role] }),
    foreignKey({ name: "space_roles_member_fk", columns: [t.spaceId, t.userId], foreignColumns: [spaceMembers.spaceId, spaceMembers.userId] }).onDelete("cascade"),
    check("space_roles_role", sql`${t.role} in ('writes', 'approves', 'builds', 'administers')`),
  ],
);

// The links that let a person join a space. Each one works once, for 7 days (src/core/invites.ts).
export const spaceInvites = pgTable("space_invites", {
  id: serial("id").primaryKey(),
  spaceId: integer("space_id").notNull().references(() => spaces.id, { onDelete: "cascade" }),
  // The SHA-256 of the token in the link. The token itself is never stored.
  tokenHash: text("token_hash").notNull().unique(),
  roles: text("roles", { enum: roles }).array().notNull(),
  // The products it gives access to, with those roles on each one; null for the whole space.
  productIds: integer("product_ids").array(),
  // Where Rulark sent the link, while the invite is open.
  email: text("email"),
  invitedBy: text("invited_by").notNull().references(() => users.id, { onDelete: "cascade" }),
  madeAt: timestamp("made_at", { withTimezone: true }).notNull().defaultNow(),
  // When someone joined with it or an administrator cancelled it.
  closedAt: timestamp("closed_at", { withTimezone: true }),
});

// The spaces that the person ticked when authorizing an agent (src/core/agents.ts).
export const agentSpaces = pgTable(
  "agent_spaces",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull().references(() => oauthClients.clientId, { onDelete: "cascade" }),
    spaceId: integer("space_id").notNull().references(() => spaces.id, { onDelete: "cascade" }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.clientId, table.spaceId] })],
);

// Per permission of an agent: the day of its last request in UTC, as YYYY-MM-DD, or, while requested is false, the day
// the 90 days of the permission count from (src/core/agents.ts).
export const agentUses = pgTable(
  "agent_uses",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull().references(() => oauthClients.clientId, { onDelete: "cascade" }),
    day: text("day").notNull(),
    requested: boolean("requested").notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.clientId] })],
);

// The registrations that someone authorized at least once, which are never erased (src/core/agents.ts).
export const authorizedClients = pgTable("authorized_clients", {
  clientId: text("client_id").primaryKey().references(() => oauthClients.clientId, { onDelete: "cascade" }),
});

// Every prefix that a product has or had, in any space. The database fills it when a product is saved.
export const spacePrefixes = pgTable("space_prefixes", {
  prefix: text("prefix").primaryKey(),
  spaceId: integer("space_id").references(() => spaces.id, { onDelete: "set null" }),
});

// The repositories connected in every space, so that a proven one stays in one space alone (RULARK-053). The database fills it when a
// space saves its connections.
export const spaceRepositories = pgTable(
  "space_repositories",
  {
    spaceId: integer("space_id").notNull().references(() => spaces.id, { onDelete: "cascade" }),
    productId: integer("product_id").notNull(),
    // In lowercase, because GitHub ignores the case of a name.
    name: text("name").notNull(),
    githubId: bigint("github_id", { mode: "number" }),
  },
  (t) => [primaryKey({ columns: [t.spaceId, t.productId] }), index("space_repositories_name").on(t.name), index("space_repositories_github_id").on(t.githubId)],
);

// The files of drizzle/space, which the database runs when a space is created. Each deploy writes them.
export const spaceMigrations = pgTable("space_migrations", {
  number: integer("number").primaryKey(),
  statements: text("statements").array().notNull(),
});

export * from "./auth-schema";
