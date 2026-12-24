import pg from "pg";
import { createApp } from "../app";
import type { SignInConfig } from "../auth";
import { createDb } from "../db/client";
import { logToStderr } from "../log";
import { type ConnectedRepositories, githubActionsKeys } from "../status-evidence";
import { mayProbe, probeSpaces, SPACE_PROBE_PATH } from "../space-probe";
import { fontResponse } from "../web/font-response";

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
  // Comma-separated numeric ids of the repositories whose CI may send evidence (https://api.github.com/repos/<owner>/<name> shows one).
  CONNECTED_REPOSITORY_IDS: string;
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

// No id connects no repository, and then Rulark refuses all evidence.
export function connectedRepositories(env: Pick<Env, "CONNECTED_REPOSITORY_IDS">): ConnectedRepositories {
  return { ids: idSet(env.CONNECTED_REPOSITORY_IDS ?? ""), keys: githubActionsKeys() };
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
    // Anyone may read the fonts, so they must not cost a database connection.
    const font = fontResponse(new URL(request.url).pathname);
    if (font) return font;
    const signIn = signInConfig(env);
    const client = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
    await client.connect();
    if (new URL(request.url).pathname === SPACE_PROBE_PATH && (await mayProbe(request))) {
      // Runs to its cleanup even when the caller leaves.
      const probe = probeSpaces(client).finally(() => client.end());
      ctx.waitUntil(probe);
      return Response.json(await probe);
    }
    const limitOpenRoutes = async (r: Request) => (await env.RATE_LIMIT_OPEN_ROUTES.limit({ key: rateLimitKey(r.headers.get("cf-connecting-ip")) })).success;
    const response = await createApp({ db: createDb(client), log: logToStderr, signIn, connected: connectedRepositories(env), limitOpenRoutes }).fetch(request);
    ctx.waitUntil(client.end());
    return response;
  },
};
