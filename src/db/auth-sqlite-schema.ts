// Better Auth's tables in D1, as auth-schema.ts has them for PostgreSQL. Better Auth writes lists and JSON to SQLite as text
// that it encodes and decodes itself, so those columns are plain text.
import { index, integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";
import { now, time } from "./sqlite-columns";

export const users = sqliteTable("users", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: integer("email_verified", { mode: "boolean" }).default(false).notNull(),
  image: text("image"),
  createdAt: now("created_at"),
  updatedAt: now("updated_at").$onUpdate(() => new Date()),
  githubId: text("github_id"),
  githubLogin: text("github_login"),
  blockedAt: time("blocked_at"),
  changeView: text("change_view"),
  lastChangeView: text("last_change_view"),
  theme: text("theme"),
  afterApproval: text("after_approval"),
  dateFormat: text("date_format"),
  dailyEmail: text("daily_email"),
});

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  expiresAt: time("expires_at").notNull(),
  token: text("token").notNull().unique(),
  createdAt: now("created_at"),
  updatedAt: time("updated_at").$onUpdate(() => new Date()).notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
}, (table) => [
  index("sessions_user_id_idx").on(table.userId),
]);

export const accounts = sqliteTable("accounts", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: time("access_token_expires_at"),
  refreshTokenExpiresAt: time("refresh_token_expires_at"),
  scope: text("scope"),
  password: text("password"),
  createdAt: now("created_at"),
  updatedAt: time("updated_at").$onUpdate(() => new Date()).notNull(),
}, (table) => [
  index("accounts_user_id_idx").on(table.userId),
]);

export const verifications = sqliteTable("verifications", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: time("expires_at").notNull(),
  createdAt: now("created_at"),
  updatedAt: now("updated_at").$onUpdate(() => new Date()),
}, (table) => [
  index("verifications_identifier_idx").on(table.identifier),
]);

export const jwks = sqliteTable("jwks", {
  id: text("id").primaryKey(),
  publicKey: text("public_key").notNull(),
  privateKey: text("private_key").notNull(),
  createdAt: time("created_at").notNull(),
  expiresAt: time("expires_at"),
  alg: text("alg"),
  crv: text("crv"),
});

export const oauthClients = sqliteTable("oauth_clients", {
  id: text("id").primaryKey(),
  clientId: text("client_id").notNull().unique(),
  clientSecret: text("client_secret"),
  clientDiscoveryId: text("client_discovery_id"),
  disabled: integer("disabled", { mode: "boolean" }).default(false),
  skipConsent: integer("skip_consent", { mode: "boolean" }),
  enableEndSession: integer("enable_end_session", { mode: "boolean" }),
  subjectType: text("subject_type"),
  scopes: text("scopes"),
  clientCredentialsScopes: text("client_credentials_scopes").default("[]"),
  userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
  createdAt: time("created_at"),
  updatedAt: time("updated_at"),
  name: text("name"),
  uri: text("uri"),
  icon: text("icon"),
  contacts: text("contacts"),
  tos: text("tos"),
  policy: text("policy"),
  softwareId: text("software_id"),
  softwareVersion: text("software_version"),
  softwareStatement: text("software_statement"),
  redirectUris: text("redirect_uris").notNull(),
  postLogoutRedirectUris: text("post_logout_redirect_uris"),
  backchannelLogoutUri: text("backchannel_logout_uri"),
  backchannelLogoutSessionRequired: integer("backchannel_logout_session_required", { mode: "boolean" }),
  tokenEndpointAuthMethod: text("token_endpoint_auth_method"),
  applicationType: text("application_type"),
  jwks: text("jwks"),
  jwksUri: text("jwks_uri"),
  grantTypes: text("grant_types"),
  responseTypes: text("response_types"),
  requirePKCE: integer("require_pkce", { mode: "boolean" }),
  dpopBoundAccessTokens: integer("dpop_bound_access_tokens", { mode: "boolean" }).default(false),
  referenceId: text("reference_id"),
  metadata: text("metadata"),
}, (table) => [
  index("oauth_clients_user_id_idx").on(table.userId),
]);

export const oauthResources = sqliteTable("oauth_resources", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull().unique(),
  name: text("name").notNull(),
  accessTokenTtl: integer("access_token_ttl"),
  refreshTokenTtl: integer("refresh_token_ttl"),
  signingAlgorithm: text("signing_algorithm"),
  signingKeyId: text("signing_key_id"),
  allowedScopes: text("allowed_scopes"),
  customClaims: text("custom_claims"),
  dpopBoundAccessTokensRequired: integer("dpop_bound_access_tokens_required", { mode: "boolean" }).default(false),
  disabled: integer("disabled", { mode: "boolean" }).default(false),
  createdAt: time("created_at"),
  updatedAt: time("updated_at"),
  policyVersion: integer("policy_version").default(1),
  metadata: text("metadata"),
});

export const oauthClientResources = sqliteTable("oauth_client_resources", {
  id: text("id").primaryKey(),
  clientId: text("client_id").notNull().references(() => oauthClients.clientId, { onDelete: "cascade" }),
  resourceId: text("resource_id").notNull().references(() => oauthResources.identifier, { onDelete: "cascade" }),
  metadata: text("metadata"),
  createdAt: time("created_at"),
}, (table) => [
  uniqueIndex("oauthClientResources_clientId_resourceId_uidx").on(table.clientId, table.resourceId),
  index("oauth_client_resources_client_id_idx").on(table.clientId),
  index("oauth_client_resources_resource_id_idx").on(table.resourceId),
]);

export const oauthRefreshTokens = sqliteTable("oauth_refresh_tokens", {
  id: text("id").primaryKey(),
  token: text("token").notNull().unique(),
  clientId: text("client_id").notNull().references(() => oauthClients.clientId, { onDelete: "cascade" }),
  sessionId: text("session_id").references(() => sessions.id, { onDelete: "set null" }),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  referenceId: text("reference_id"),
  authorizationCodeId: text("authorization_code_id"),
  resources: text("resources"),
  requestedUserInfoClaims: text("requested_user_info_claims"),
  expiresAt: time("expires_at"),
  createdAt: time("created_at"),
  revoked: time("revoked"),
  rotatedAt: time("rotated_at"),
  rotationReplayResponse: text("rotation_replay_response"),
  rotationReplayExpiresAt: time("rotation_replay_expires_at"),
  authTime: time("auth_time"),
  confirmation: text("confirmation"),
  scopes: text("scopes").notNull(),
}, (table) => [
  index("oauth_refresh_tokens_client_id_idx").on(table.clientId),
  index("oauth_refresh_tokens_session_id_idx").on(table.sessionId),
  index("oauth_refresh_tokens_user_id_idx").on(table.userId),
  index("oauth_refresh_tokens_authorization_code_id_idx").on(table.authorizationCodeId),
]);

export const oauthAccessTokens = sqliteTable("oauth_access_tokens", {
  id: text("id").primaryKey(),
  token: text("token").unique(),
  clientId: text("client_id").notNull().references(() => oauthClients.clientId, { onDelete: "cascade" }),
  sessionId: text("session_id").references(() => sessions.id, { onDelete: "set null" }),
  userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
  referenceId: text("reference_id"),
  authorizationCodeId: text("authorization_code_id"),
  resources: text("resources"),
  requestedUserInfoClaims: text("requested_user_info_claims"),
  refreshId: text("refresh_id").references(() => oauthRefreshTokens.id, { onDelete: "cascade" }),
  expiresAt: time("expires_at"),
  createdAt: time("created_at"),
  revoked: time("revoked"),
  confirmation: text("confirmation"),
  scopes: text("scopes").notNull(),
}, (table) => [
  index("oauth_access_tokens_client_id_idx").on(table.clientId),
  index("oauth_access_tokens_session_id_idx").on(table.sessionId),
  index("oauth_access_tokens_user_id_idx").on(table.userId),
  index("oauth_access_tokens_authorization_code_id_idx").on(table.authorizationCodeId),
  index("oauth_access_tokens_refresh_id_idx").on(table.refreshId),
]);

export const oauthConsents = sqliteTable("oauth_consents", {
  id: text("id").primaryKey(),
  clientId: text("client_id").notNull().references(() => oauthClients.clientId, { onDelete: "cascade" }),
  userId: text("user_id").references(() => users.id, { onDelete: "cascade" }),
  referenceId: text("reference_id"),
  resources: text("resources"),
  requestedUserInfoClaims: text("requested_user_info_claims"),
  scopes: text("scopes").notNull(),
  createdAt: time("created_at"),
  updatedAt: time("updated_at"),
}, (table) => [
  index("oauth_consents_client_id_idx").on(table.clientId),
  index("oauth_consents_user_id_idx").on(table.userId),
]);

export const oauthClientAssertions = sqliteTable("oauth_client_assertions", {
  id: text("id").primaryKey(),
  expiresAt: time("expires_at").notNull(),
});
