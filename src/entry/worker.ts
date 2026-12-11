import pg from "pg";
import { createApp } from "../app";
import type { SignInConfig } from "../auth";
import { createDb } from "../db/client";
import { logToStderr } from "../log";

// Variables and secrets of Rulark's own Rulark (ADR 0003). Secrets: BETTER_AUTH_SECRET, GITHUB_CLIENT_SECRET.
export interface Env {
  HYPERDRIVE: { connectionString: string };
  // Public URL of the Worker, for example https://rulark.example.workers.dev.
  BETTER_AUTH_URL: string;
  BETTER_AUTH_SECRET: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  // Comma-separated GitHub logins that may sign in.
  ALLOWED_GITHUB_LOGINS: string;
}

export function signInConfig(env: Env): SignInConfig {
  const names = ["BETTER_AUTH_URL", "BETTER_AUTH_SECRET", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "ALLOWED_GITHUB_LOGINS"] as const;
  const missing = names.filter((name) => !env[name]?.trim());
  if (missing.length) throw new Error(`Rulark's sign-in is not configured: ${missing.join(", ")} not set`);
  return {
    baseUrl: env.BETTER_AUTH_URL.trim().replace(/\/+$/, ""),
    secret: env.BETTER_AUTH_SECRET,
    github: { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET },
    allowedLogins: new Set(
      env.ALLOWED_GITHUB_LOGINS.split(",")
        .map((login) => login.trim().toLowerCase())
        .filter(Boolean),
    ),
  };
}

export default {
  async fetch(request: Request, env: Env, ctx: { waitUntil(promise: Promise<unknown>): void }): Promise<Response> {
    const signIn = signInConfig(env);
    const client = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
    await client.connect();
    const response = await createApp({ db: createDb(client), log: logToStderr, signIn }).fetch(request);
    ctx.waitUntil(client.end());
    return response;
  },
};
