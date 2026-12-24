import pg from "pg";
import { createApp } from "../app";
import type { SignInConfig } from "../auth";
import { createDb } from "../db/client";
import { logToStderr } from "../log";
import { type ConnectedRepositories, githubActionsKeys } from "../status-evidence";
import { fontResponse } from "../web/font-response";

// Variables and secrets of Rulark's own Rulark (ADR 0003). Secrets: BETTER_AUTH_SECRET, GITHUB_CLIENT_SECRET.
export interface Env {
  HYPERDRIVE: { connectionString: string };
  // Public URL of the Worker, for example https://rulark.example.com.
  BETTER_AUTH_URL: string;
  // A public URL the Worker had before and still answers at, when it moved.
  FORMER_URL?: string;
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
    baseUrl: baseUrl(env.BETTER_AUTH_URL),
    secret: env.BETTER_AUTH_SECRET,
    github: { clientId: env.GITHUB_CLIENT_ID, clientSecret: env.GITHUB_CLIENT_SECRET },
    allowedGithubIds: idSet(env.ALLOWED_GITHUB_IDS),
  };
}

function baseUrl(setting: string): string {
  return setting.trim().replace(/\/+$/, "");
}

// The sign-in configuration at the URL this request came to, or the redirect for a page asked for at the former URL.
// Agents and CI runs hold tokens made for the URL they connected to, and MCP clients drop their token on a redirect to
// another host, so what they call keeps answering at the former URL, with that URL as its own.
export function atRequestedUrl(request: Request, signIn: SignInConfig, formerUrl: string | undefined): SignInConfig | Response {
  const url = new URL(request.url);
  if (!formerUrl || url.origin !== baseUrl(formerUrl)) return signIn;
  // A form sent from a page opened before the move still saves; the page after it is at the current URL.
  const isPage = request.method === "GET" && !AGENT_PATHS.test(url.pathname) && !(url.pathname === "/sign-in" && url.searchParams.has("sig"));
  // Temporary, because browsers keep a permanent redirect even after a rollback.
  if (isPage) return new Response(null, { status: 302, headers: { location: signIn.baseUrl + url.pathname + url.search } });
  return { ...signIn, baseUrl: url.origin };
}

// What MCP clients and CI runs call, and the consent page an authorization request leads to; /sign-in is on that way
// only with a signed request.
const AGENT_PATHS = /^\/(mcp|status-evidence|consent|api\/auth\/.*|\.well-known\/.*)$/;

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
    const configured = signInConfig(env);
    const signIn = atRequestedUrl(request, configured, env.FORMER_URL);
    if (signIn instanceof Response) return signIn;
    const client = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
    await client.connect();
    const limitOpenRoutes = async (r: Request) => (await env.RATE_LIMIT_OPEN_ROUTES.limit({ key: rateLimitKey(r.headers.get("cf-connecting-ip")) })).success;
    const response = await createApp({ db: createDb(client), log: logToStderr, signIn, webOrigin: configured.baseUrl, connected: connectedRepositories(env), limitOpenRoutes }).fetch(request);
    ctx.waitUntil(client.end());
    return response;
  },
};
