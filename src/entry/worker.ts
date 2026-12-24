import pg from "pg";
import { createApp } from "../app";
import { mcpResource, type SignInConfig } from "../auth";
import { createDb } from "../db/client";
import { logToStderr } from "../log";
import { githubActionsKeys } from "../status-evidence";
import { fontResponse } from "../web/font-response";
import { homeResponse } from "../web/home-page";

// Variables and secrets of Rulark's own Rulark (ADR 0003). Secrets: BETTER_AUTH_SECRET, GITHUB_CLIENT_SECRET.
export interface Env {
  HYPERDRIVE: { connectionString: string };
  // Public URL of the Worker, for example https://rulark.example.workers.dev.
  BETTER_AUTH_URL: string;
  // The address of Rulark Cloud, the only Rulark with a home page. This Worker is Rulark Cloud when BETTER_AUTH_URL is that
  // address, so a copy of wrangler.jsonc with another BETTER_AUTH_URL has no home page. Not set, there is none either.
  RULARK_CLOUD_URL?: string;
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
    allowedGithubIds: idSet(env.ALLOWED_GITHUB_IDS),
  };
}

function idSet(list: string): Set<string> {
  return new Set(
    list
      .split(",")
      .map((id) => id.trim())
      .filter(Boolean),
  );
}

// One client's key: its IPv4 address, or the /64 prefix of its IPv6 address, since one network gets a whole /64.
export function rateLimitKey(ip: string | null): string {
  if (!ip) return "unknown";
  if (!ip.includes(":")) return ip;
  const [head = "", tail = ""] = ip.toLowerCase().split("::");
  const left = head.split(":").filter(Boolean);
  const right = tail.split(":").filter(Boolean);
  const groups = [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right];
  return `${groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

export default {
  async fetch(request: Request, env: Env, ctx: { waitUntil(promise: Promise<unknown>): void }): Promise<Response> {
    // Anyone may read the fonts and the home page, so they must not cost a database connection.
    const font = fontResponse(new URL(request.url).pathname);
    if (font) return font;
    const signIn = signInConfig(env);
    const home = signIn.baseUrl === env.RULARK_CLOUD_URL ? homeResponse(request, mcpResource(signIn)) : undefined;
    if (home) return home;
    const client = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
    await client.connect();
    const limitOpenRoutes = async (r: Request) => (await env.RATE_LIMIT_OPEN_ROUTES.limit({ key: rateLimitKey(r.headers.get("cf-connecting-ip")) })).success;
    const response = await createApp({ db: createDb(client), log: logToStderr, signIn, githubActionsKeys: githubActionsKeys(), limitOpenRoutes }).fetch(request);
    ctx.waitUntil(client.end());
    return response;
  },
};
