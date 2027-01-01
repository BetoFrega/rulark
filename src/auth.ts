import { mcp } from "@better-auth/mcp";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError } from "better-auth/api";
import { betterAuth } from "better-auth/minimal";
import { jwt } from "better-auth/plugins";
import { linkSignIn } from "./link-sign-in";
import { describeError, type Log } from "./log";

// How people sign in (ADR 0003). The Node entries pass no SignInConfig and stay on localhost without login.
export interface SignInConfig {
  // Public URL of this Rulark, without a trailing slash, for example https://rulark.example.com.
  baseUrl: string;
  secret: string;
  // Without it, the one person of a Rulark on their own machine signs in with a link (src/link-sign-in.ts).
  github?: { clientId: string; clientSecret: string };
  // GitHub's numeric account ids, as strings. A login can pass to another account after a rename; an id cannot.
  allowedGithubIds: ReadonlySet<string>;
  // Accounts off the allowlist that this instance lets in anyway, and the page it offers to those it refuses (ADR 0008).
  admits?: (githubId: string) => Promise<boolean>;
  refusedPath?: string;
}

export type GitHubSignIn = SignInConfig & Required<Pick<SignInConfig, "github">>;

export const AUTH_BASE_PATH = "/api/auth";
export const LOGIN_NOT_ALLOWED = "LOGIN_NOT_ALLOWED";

// The user's GitHub login, which approvals record, when this instance lets the user's GitHub account id in.
export async function allowedLogin(config: SignInConfig, user: object | null | undefined): Promise<string | undefined> {
  const id = user && "githubId" in user ? user.githubId : undefined;
  const login = user && "githubLogin" in user ? user.githubLogin : undefined;
  if (typeof id !== "string" || typeof login !== "string") return undefined;
  return config.allowedGithubIds.has(id) || (await config.admits?.(id)) ? login : undefined;
}

export function mcpResource(config: SignInConfig): string {
  return `${config.baseUrl}/mcp`;
}

// Where Better Auth keeps its tables. PostgreSQL is what runs today; D1 takes its place at the switch (ADR 0010).
type Tables = Record<"users" | "sessions" | "accounts" | "verifications" | "jwks" | "oauthClients" | "oauthResources" | "oauthClientResources" | "oauthRefreshTokens" | "oauthAccessTokens" | "oauthConsents" | "oauthClientAssertions", unknown>;

export function authDatabase(db: object, provider: "pg" | "sqlite", tables: Tables) {
  return drizzleAdapter(db as Parameters<typeof drizzleAdapter>[0], {
    provider,
    schema: {
      user: tables.users,
      session: tables.sessions,
      account: tables.accounts,
      verification: tables.verifications,
      jwks: tables.jwks,
      oauthClient: tables.oauthClients,
      oauthResource: tables.oauthResources,
      oauthClientResource: tables.oauthClientResources,
      oauthRefreshToken: tables.oauthRefreshTokens,
      oauthAccessToken: tables.oauthAccessTokens,
      oauthConsent: tables.oauthConsents,
      oauthClientAssertion: tables.oauthClientAssertions,
    },
  });
}

export function createAuth(database: ReturnType<typeof authDatabase>, config: SignInConfig, log: Log) {
  return betterAuth({
    baseURL: config.baseUrl,
    basePath: AUTH_BASE_PATH,
    secret: config.secret,
    logger: {
      // One JSON line per message (OBSERVABILITY.md §3). Of the extra arguments only an error's message and stack are
      // kept: the others, and a database error's query parameters, can hold tokens (§4).
      log: (level, message, ...args) => {
        const error = args.find((arg) => arg instanceof Error);
        log("auth.message", { level, message, ...(error && { error: describeError(error) }) });
      },
    },
    database,
    // Rulark never calls GitHub after sign-in; the GitHub tokens Better Auth keeps are encrypted with the secret.
    account: { encryptOAuthTokens: true },
    // The JWT plugin's /token would hand out browser-session JWTs signed with the access-token key.
    disabledPaths: ["/token"],
    // input: true lets mapProfileToUser set it; no HTTP route that takes user input is exposed (src/app.ts).
    user: {
      additionalFields: {
        githubId: { type: "string", required: false, input: true },
        githubLogin: { type: "string", required: false, input: true },
      },
    },
    socialProviders: config.github && {
      github: {
        clientId: config.github.clientId,
        clientSecret: config.github.clientSecret,
        // Keeps githubLogin current when the person renames their GitHub account.
        overrideUserInfoOnSignIn: true,
        mapProfileToUser: (profile) => ({ githubId: String(profile.id), githubLogin: profile.login }),
      },
    },
    // An account off the allowlist is refused before Rulark stores anything about it. Every request checks the
    // allowlist again (src/app.ts), so taking an id off it also locks out its existing session and tokens, unless the instance
    // lets that account in by other means.
    databaseHooks: {
      user: {
        create: {
          before: async (user) => {
            if (!(await allowedLogin(config, user))) throw new APIError("FORBIDDEN", { code: LOGIN_NOT_ALLOWED, message: "This GitHub account is not on Rulark's allowlist." });
          },
        },
      },
    },
    plugins: [
      jwt({ disableSettingJwtHeader: true }),
      mcp({
        loginPage: "/sign-in",
        consentPage: "/consent",
        resource: mcpResource(config),
        // Its row is checked once per process, not on every request.
        resourceSeedScope: "process",
        // Tokens only reach Rulark's MCP tools; offline_access lets a connector refresh without a new sign-in.
        scopes: ["offline_access"],
        allowDynamicClientRegistration: true,
        allowUnauthenticatedClientRegistration: true,
        clientRegistrationDefaultApplicationType: "infer",
        clientRegistrationDefaultScopes: ["offline_access"],
      }),
      linkSignIn(),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;
