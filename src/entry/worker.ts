import pg from "pg";
import { createApp } from "../app";
import type { SignInConfig } from "../auth";
import { eraseDueSpaces } from "../core/deletion";
import type { InstanceData } from "../core/account";
import { eraseExpiredRecords } from "../core/expired-records";
import type { Extension } from "../extension";
import { type Encryption, moveSpaceKeys } from "../core/texts";
import { createDb, type Db } from "../db/client";
import type { GitHubAppConfig } from "../github-app";
import { describeError, logToStderr } from "../log";
import { createPrChecks } from "../pr-checks";
import { githubActionsKeys } from "../status-evidence";
import { fontResponse } from "../web/font-response";
import type { Email, SendEmail } from "../web/invite-email";

// Variables and secrets of a Rulark on Workers (README, "Sign-in on the Workers entry"). Secrets: BETTER_AUTH_SECRET, GITHUB_CLIENT_SECRET, RULARK_MASTER_KEY,
// GITHUB_APP_PRIVATE_KEY, GITHUB_APP_WEBHOOK_SECRET.
export interface Env {
  HYPERDRIVE: { connectionString: string };
  // Public URL of the Worker, for example https://rulark.example.com.
  BETTER_AUTH_URL: string;
  // A public URL the Worker had before and still answers at, when it moved.
  FORMER_URL?: string;
  BETTER_AUTH_SECRET: string;
  GITHUB_CLIENT_ID: string;
  GITHUB_CLIENT_SECRET: string;
  // Per-IP limit on the routes anyone can call ("ratelimits" in the Wrangler configuration).
  RATE_LIMIT_OPEN_ROUTES: { limit(options: { key: string }): Promise<{ success: boolean }> };
  // Encrypts the key of each space, and so its text (ADR 0006). Losing it loses the text.
  RULARK_MASTER_KEY?: string;
  // Set only while the master key is being replaced (README, "Replacing the master key").
  RULARK_MASTER_KEY_NEXT?: string;
  RULARK_MASTER_KEY_FORMER?: string;
  // Cloudflare Email Service (wrangler.jsonc, "send_email"), and the address on a domain set up there that Rulark sends from.
  EMAIL?: { send(email: Email & { from: { email: string; name: string } }): Promise<unknown> };
  EMAIL_FROM?: string;
  // Comma-separated numeric ids of the GitHub accounts that may sign in (https://api.github.com/users/<login> shows one).
  ALLOWED_GITHUB_IDS: string;
  // The GitHub App that checks pull requests (README, "Checking pull requests"). All three, or none.
  GITHUB_APP_ID?: string;
  GITHUB_APP_PRIVATE_KEY?: string;
  GITHUB_APP_WEBHOOK_SECRET?: string;
}

// A set that is not complete, as while someone adds the secrets one by one, leaves the checks off and the rest of Rulark up.
export function githubAppConfig(env: Env): GitHubAppConfig | undefined {
  const names = ["GITHUB_APP_ID", "GITHUB_APP_PRIVATE_KEY", "GITHUB_APP_WEBHOOK_SECRET"] as const;
  const missing = names.filter((name) => !env[name]?.trim());
  if (missing.length === 0) return { id: env.GITHUB_APP_ID!.trim(), privateKey: env.GITHUB_APP_PRIVATE_KEY!, webhookSecret: env.GITHUB_APP_WEBHOOK_SECRET! };
  if (missing.length < names.length) logToStderr("pr_check.not_configured", { missing });
  return undefined;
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

export function encryptionConfig(env: Env): Encryption {
  const read = (name: "RULARK_MASTER_KEY" | "RULARK_MASTER_KEY_NEXT" | "RULARK_MASTER_KEY_FORMER") => {
    const key = env[name]?.trim() ?? "";
    if (key && key.length < 32) throw new Error(`Rulark cannot encrypt the text of its spaces: set ${name} to at least 32 characters`);
    return key;
  };
  const masterKey = read("RULARK_MASTER_KEY");
  if (!masterKey) throw new Error("Rulark cannot encrypt the text of its spaces: set RULARK_MASTER_KEY to at least 32 characters");
  const next = read("RULARK_MASTER_KEY_NEXT");
  const former = read("RULARK_MASTER_KEY_FORMER");
  // The former key opens the key of another space, so without this check any RULARK_MASTER_KEY could seal the key of a new one.
  if (former && masterKey !== former && masterKey !== next) throw new Error("While RULARK_MASTER_KEY_FORMER is set, RULARK_MASTER_KEY must equal it or RULARK_MASTER_KEY_NEXT");
  return { masterKey, sealing: true, otherMasterKeys: [next, former].filter(Boolean) };
}

// Keys move once the current master key is the next one and a former one is set, so that the new key was set twice before anything
// is stored under it, and every version still answering has it too (README, "Replacing the master key"). It runs after a response, once a minute in each instance, and logs how many spaces are left.
const MOVE_AGAIN_MS = 60_000;
let moveFrom = 0;
async function moveKeys(env: Env, encryption: Encryption): Promise<void> {
  const former = env.RULARK_MASTER_KEY_FORMER?.trim();
  if (!former || former === encryption.masterKey || env.RULARK_MASTER_KEY_NEXT?.trim() !== encryption.masterKey || Date.now() < moveFrom) return;
  moveFrom = Date.now() + MOVE_AGAIN_MS;
  const client = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
  try {
    await client.connect();
    const { moved, left, failures } = await moveSpaceKeys(createDb(client), encryption);
    for (const { space, error } of failures) logToStderr("master_key.move_failed", { space, error: describeError(error) });
    logToStderr("master_key.moved", { moved, left });
  } catch (error) {
    logToStderr("master_key.move_failed", { error: describeError(error) });
  } finally {
    await client.end();
  }
}

// Without both settings, an invite has only the link to copy.
export function emailSender({ EMAIL, EMAIL_FROM }: Env): SendEmail | undefined {
  if (!EMAIL || !EMAIL_FROM) return undefined;
  return async (email) => void (await EMAIL.send({ ...email, from: { email: EMAIL_FROM, name: "Rulark" } }));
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
  const isPage = ["GET", "HEAD"].includes(request.method) && !AGENT_PATHS.test(url.pathname) && !(url.pathname === "/sign-in" && url.searchParams.has("sig"));
  // Temporary, because browsers keep a permanent redirect even after a rollback.
  if (isPage) return new Response(null, { status: 302, headers: { location: signIn.baseUrl + url.pathname + url.search } });
  return { ...signIn, baseUrl: url.origin };
}

// What MCP clients call, and the consent page an authorization request leads to; /sign-in is on that way
// only with a signed request.
const AGENT_PATHS = /^\/(mcp|consent|api\/auth\/.*|\.well-known\/.*)$/;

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

// For work that goes on after the response, when the connection of the request is closing.
async function onOwnConnection(connectionString: string, work: (db: Db) => Promise<void>): Promise<void> {
  const client = new pg.Client({ connectionString });
  try {
    await client.connect();
    await work(createDb(client));
  } finally {
    await client.end();
  }
}

// The daily run of the cron trigger (the Wrangler configuration, "triggers"): erases the spaces whose deletion is due, and what expired. What
// fails stays due for the next run.
async function eraseDue(connectionString: string, instance?: InstanceData): Promise<void> {
  const client = new pg.Client({ connectionString });
  try {
    await client.connect();
    // First, and on its own, so that neither erasure stops the other.
    await eraseExpiredRecords(createDb(client), instance).catch((error: unknown) => logToStderr("expired_records.erasure_failed", { error: describeError(error) }));
    const { erased, failures } = await eraseDueSpaces(createDb(client));
    for (const space of erased) logToStderr("space.erased", { space });
    for (const { space, error } of failures) logToStderr("space.erasure_failed", { space, error: describeError(error) });
  } finally {
    await client.end();
  }
}

export interface Worker {
  fetch(request: Request, env: Env, ctx: { waitUntil(promise: Promise<unknown>): void }): Promise<Response>;
  // What the cron trigger runs once a day.
  scheduled(event: unknown, env: Env): Promise<void>;
}

// What an instance does with a request after the redirect from the former URL. answer() connects to the database and
// lets the app answer.
type Handler = (request: Request, signIn: SignInConfig, answer: () => Promise<Response>) => Promise<Response>;

// extend: what this instance adds to the app, from its variables (ADR 0008).
export const createWorker = (handle: Handler = (_request, _signIn, answer) => answer(), extend?: (env: Env) => Extension): Worker => ({
  scheduled: (_event, env) => eraseDue(env.HYPERDRIVE.connectionString, extend?.(env).account),
  async fetch(request: Request, env, ctx) {
    // Anyone may read the fonts, so they must not cost a database connection.
    const font = fontResponse(new URL(request.url).pathname);
    if (font) return font;
    const configured = signInConfig(env);
    const encryption = encryptionConfig(env);
    const signIn = atRequestedUrl(request, configured, env.FORMER_URL);
    if (signIn instanceof Response) return signIn;
    return handle(request, signIn, async () => {
      const client = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
      await client.connect();
      const app = githubAppConfig(env);
      const prChecks = app && createPrChecks({ app, origin: configured.baseUrl, log: logToStderr, later: (work, failed) => ctx.waitUntil(onOwnConnection(env.HYPERDRIVE.connectionString, work).catch(failed)) });
      const limitOpenRoutes = async (r: Request) => (await env.RATE_LIMIT_OPEN_ROUTES.limit({ key: rateLimitKey(r.headers.get("cf-connecting-ip")) })).success;
      const response = await createApp({ db: createDb(client), log: logToStderr, signIn, webOrigin: configured.baseUrl, githubActionsKeys: githubActionsKeys(), limitOpenRoutes, encryption, sendEmail: emailSender(env), extension: extend?.(env), prChecks }).fetch(request);
      ctx.waitUntil(client.end());
      // A request that the rate limit refuses must not write to the database (ADR 0003).
      if (response.status !== 429) ctx.waitUntil(moveKeys(env, encryption));
      return response;
    });
  },
});

export default createWorker();
