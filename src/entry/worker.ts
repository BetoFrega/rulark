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
  // Per-IP limit on the routes anyone can call (wrangler.jsonc, "ratelimits").
  RATE_LIMIT_OPEN_ROUTES: { limit(options: { key: string }): Promise<{ success: boolean }> };
  // Comma-separated numeric ids of the GitHub accounts that may sign in (https://api.github.com/users/<login> shows one).
  ALLOWED_GITHUB_IDS: string;
}

export function signInConfig(env: Env): SignInConfig {
  const names = ["BETTER_AUTH_URL", "BETTER_AUTH_SECRET", "GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "ALLOWED_GITHUB_IDS"] as const;
  const missing = names.filter((name) => !env[name]?.trim());
  if (missing.length) throw new Error(`Rulark's sign-in is not configured: ${missing.join(", ")} not set`);
  return {
    baseUrl: env.BETTER_AUTH_URL.trim().replace(/\/+$/, ""),
    secret: env.BETTER_AUTH_SECRET,
    github: { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET },
    allowedGithubIds: new Set(
      env.ALLOWED_GITHUB_IDS.split(",")
        .map((id) => id.trim())
        .filter(Boolean),
    ),
  };
}

export default {
  async fetch(request: Request, env: Env, ctx: { waitUntil(promise: Promise<unknown>): void }): Promise<Response> {
    const signIn = signInConfig(env);
    const client = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
    await client.connect();
    const limitOpenRoutes = async (r: Request) => (await env.RATE_LIMIT_OPEN_ROUTES.limit({ key: r.headers.get("cf-connecting-ip") ?? "unknown" })).success;
    const response = await createApp({ db: createDb(client), log: logToStderr, signIn, limitOpenRoutes }).fetch(request);
    ctx.waitUntil(client.end());
    return response;
  },
};
