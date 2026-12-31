// What the spaces share, in D1 (ADR 0010): people, their sign-in and the directory that leads to each space. It says what
// schema.ts says for PostgreSQL, which is what runs today: test/sqlite-schemas.node-test.ts keeps the two alike. A space's
// members' roles and invites live with the space (space-sqlite-schema.ts).
import { index, integer, primaryKey, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { id, now, time } from "./sqlite-columns";
import { oauthClients, users } from "./auth-sqlite-schema";

export const spaces = sqliteTable("spaces", {
  id: id(),
  name: text("name").notNull(),
  // See spaces in schema.ts.
  textKey: text("text_key"),
  blockedAt: time("blocked_at"),
  deletesAt: time("deletes_at"),
  deletionCanceledBy: text("deletion_canceled_by"),
  deletionCanceledAt: time("deletion_canceled_at"),
  createdAt: now("created_at"),
});

// See spaceDeletionLinks in schema.ts.
export const spaceDeletionLinks = sqliteTable("space_deletion_links", {
  tokenHash: text("token_hash").primaryKey(),
  spaceId: integer("space_id").notNull().references(() => spaces.id, { onDelete: "cascade" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  madeAt: now("made_at"),
});

// Which spaces each person is in.
export const spaceMembers = sqliteTable(
  "space_members",
  {
    spaceId: integer("space_id").notNull().references(() => spaces.id, { onDelete: "cascade" }),
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    joinedAt: now("joined_at"),
  },
  (t) => [primaryKey({ columns: [t.spaceId, t.userId] })],
);

// The space an invite link leads to, and when each person made invites: the daily limit counts them across spaces. The invite
// itself is a row of the space.
export const inviteTokens = sqliteTable(
  "invite_tokens",
  {
    tokenHash: text("token_hash").primaryKey(),
    spaceId: integer("space_id").notNull().references(() => spaces.id, { onDelete: "cascade" }),
    invitedBy: text("invited_by").notNull().references(() => users.id, { onDelete: "cascade" }),
    madeAt: time("made_at").notNull(),
  },
  (t) => [index("invite_tokens_invited_by").on(t.invitedBy, t.madeAt)],
);

export const agentSpaces = sqliteTable(
  "agent_spaces",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull().references(() => oauthClients.clientId, { onDelete: "cascade" }),
    spaceId: integer("space_id").notNull().references(() => spaces.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.userId, t.clientId, t.spaceId] })],
);

export const agentUses = sqliteTable(
  "agent_uses",
  {
    userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull().references(() => oauthClients.clientId, { onDelete: "cascade" }),
    day: text("day").notNull(),
    requested: integer("requested", { mode: "boolean" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.clientId] })],
);

export const authorizedClients = sqliteTable("authorized_clients", {
  clientId: text("client_id").primaryKey().references(() => oauthClients.clientId, { onDelete: "cascade" }),
});

export const spacePrefixes = sqliteTable("space_prefixes", {
  prefix: text("prefix").primaryKey(),
  spaceId: integer("space_id").references(() => spaces.id, { onDelete: "set null" }),
});

export const spaceRepositories = sqliteTable(
  "space_repositories",
  {
    spaceId: integer("space_id").notNull().references(() => spaces.id, { onDelete: "cascade" }),
    productId: integer("product_id").notNull(),
    name: text("name").notNull(),
    githubId: integer("github_id"),
  },
  (t) => [primaryKey({ columns: [t.spaceId, t.productId] }), index("space_repositories_name").on(t.name), index("space_repositories_github_id").on(t.githubId)],
);

export * from "./auth-sqlite-schema";
