import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SpaceDb } from "../src/core/texts";
import { Client, type OAuthClientProvider, type OAuthDiscoveryState, StreamableHTTPClientTransport, UnauthorizedError } from "@modelcontextprotocol/client";
import { createApp } from "../src/app";
import { setPersonBlocked, setSpaceBlocked } from "../src/core/blocks";
import type { Email } from "../src/web/invite-email";
import { agentAllowed, reachedSpaces } from "../src/core/agents";
import { removeMember } from "../src/core/members";
import type { SignInConfig } from "../src/auth";
import { sql } from "drizzle-orm";
import { createLocalJWKSet } from "jose";
import pg from "pg";
import { clientConfig } from "#test-env";
import { getRule } from "../src/core/rules";
import { registerProduct } from "../src/core/products";
import { createDb } from "../src/db/client";
import { users } from "../src/db/schema";
import { makeInvite } from "../src/core/invites";
import { reachOf } from "../src/core/spaces";
import cloud from "../src/cloud/worker";
import { confirm } from "../src/cloud/email";
import worker, { atRequestedUrl, emailSender, type Env, encryptionConfig, rateLimitKey, signInConfig } from "../src/entry/worker";
import { INVITE_COOKIE } from "../src/web/routes";
import { inReadableSpace, newSpace, withTestDb } from "./db";
import { failOnLog, declare } from "./mcp-client";
import { createRule } from "./core";

// The Workers entry's app (ADR 0003), with GitHub replaced by a stub at the network boundary.
const origin = "https://rulark.test";
const config: SignInConfig = {
  baseUrl: origin,
  secret: "test-secret-not-for-production-0123456789abcdef",
  github: { clientId: "test-github-client-id", clientSecret: "test-github-client-secret" },
  allowedGithubIds: new Set(),
};

const masterKey = "test-master-key-not-for-production";
const githubActionsKeys = createLocalJWKSet({ keys: [] });

let db: SpaceDb;
let close: () => Promise<void>;
// The GitHub account the stub signs in as.
let githubLogin: string;
let githubId: number;
// Rulark's current URL in the tests where it moved there from origin.
let movedTo: string | undefined;
// The emails Rulark sent.
let sent: Email[];

beforeEach(async () => {
  ({ db, close } = await withTestDb());
  githubLogin = "Beto";
  githubId = 1;
  movedTo = undefined;
  sent = [];
  config.allowedGithubIds = new Set(["1"]);
  vi.stubGlobal("fetch", stubGitHub(globalThis.fetch));
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await close();
});

// Answers Better Auth's calls to GitHub as GitHub would for the account githubId, named githubLogin.
function stubGitHub(realFetch: typeof fetch): typeof fetch {
  return async (input, init) => {
    const url = new Request(input, init).url;
    const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    if (url === "https://github.com/login/oauth/access_token") return json({ access_token: "gho_test", token_type: "bearer", scope: "read:user,user:email" });
    if (url === "https://api.github.com/user") return json({ id: githubId, login: githubLogin, name: githubLogin, email: `${githubLogin}@example.com`, avatar_url: "" });
    if (url === "https://api.github.com/user/emails") return json([{ email: `${githubLogin}@example.com`, primary: true, verified: true }]);
    if (["github.com", "api.github.com"].includes(new URL(url).hostname)) throw new Error(`unexpected GitHub call ${url}`);
    return realFetch(input, init);
  };
}

// Each request goes to a new app instance (ADR 0002, portability fitness function) with its own database connection, closed
// as soon as there is a response, as in the Workers entry.
async function hosted(request: Request): Promise<Response> {
  const signIn = movedTo ? atRequestedUrl(request, { ...config, baseUrl: movedTo }, origin) : config;
  if (signIn instanceof Response) return signIn;
  const own = new pg.Client(clientConfig());
  await own.connect();
  const response = await createApp({ db: createDb(own), log: (event, context) => void (event === "account.deleted" || failOnLog(event, context)), signIn, webOrigin: movedTo, githubActionsKeys, encryption: { masterKey, sealing: false }, sendEmail: async (email) => void sent.push(email) }).fetch(request);
  void own.end();
  return response;
}

// A request to the Worker of Rulark Cloud, or to the one of a hosted Rulark, which fails with DATABASE_ASKED when it goes on to the app, since that needs a database.
const DATABASE_ASKED = "the app needs a database";
async function visit(path: string, init?: RequestInit, entry = cloud): Promise<Response> {
  const env = {
    BETTER_AUTH_URL: movedTo ?? origin,
    FORMER_URL: movedTo && origin,
    BETTER_AUTH_SECRET: "test-secret",
    GITHUB_CLIENT_ID: "test-github-client-id",
    GITHUB_CLIENT_SECRET: "test-github-client-secret",
    RULARK_MASTER_KEY: "test-master-key-not-for-production",
    ALLOWED_GITHUB_IDS: "1",
    get HYPERDRIVE(): Env["HYPERDRIVE"] {
      throw new Error(DATABASE_ASKED);
    },
  };
  return entry.fetch(new Request(origin + path, init), env as Env, { waitUntil: () => {} });
}

// A browser on Rulark: it keeps cookies and follows Rulark's redirects. Leaving Rulark for GitHub, it signs in
// as githubLogin and comes back through the callback; it stops at any other site and returns that response.
class Browser {
  cookies = new Map<string, string>();
  // The address of the page the browser shows.
  url = "";

  async open(path: string, init: RequestInit = {}): Promise<Response> {
    let response = await this.send(new URL(path, origin), init);
    for (let hops = 0; hops < 10 && response.status >= 300 && response.status < 400; hops++) {
      const next = new URL(response.headers.get("location")!, origin);
      if (next.origin === "https://github.com") {
        const callback = new URLSearchParams({ code: "test-code", state: next.searchParams.get("state")! });
        response = await this.send(new URL(`/api/auth/callback/github?${callback}`, origin), {});
      } else if (next.origin === origin) response = await this.send(next, {});
      else return response;
    }
    return response;
  }

  // Submits the first form on the page with this button, as a browser would. Sign out and the priority are on the page of every Rule.
  async submit(page: Response, button?: { name: string; value: string }, ticked: [string, string][] = []): Promise<Response> {
    const html = await page.text();
    const form = /<form (?:class="[^"]*" )?method="post" action="((?!\/sign-out|[^"]+\/(?:priority|refinement)")[^"]+)"[^>]*>([\s\S]*?)<\/form>/.exec(html);
    if (!form) throw new Error(`no form on the page: ${html}`);
    const fields = new URLSearchParams([...form[2]!.matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)"/g)].map((m) => [m[1]!, unescapeHtml(m[2]!)]));
    if (button) fields.set(button.name, button.value);
    for (const [name, value] of ticked) fields.append(name, value);
    return this.open(form[1]!, { method: "POST", headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: fields.toString() });
  }

  private async send(url: URL, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("accept", "text/html");
    headers.set("sec-fetch-mode", "navigate");
    if (this.cookies.size) headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    const response = await hosted(new Request(url, { ...init, headers, redirect: "manual" }));
    this.url = url.toString();
    for (const cookie of response.headers.getSetCookie()) {
      const [pair] = cookie.split(";");
      const [name, value] = [pair!.slice(0, pair!.indexOf("=")), pair!.slice(pair!.indexOf("=") + 1)];
      if (value) this.cookies.set(name, value);
      else this.cookies.delete(name);
    }
    return response;
  }
}

function unescapeHtml(text: string): string {
  return text.replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

// Signs in through GitHub as the account id named login, from the sign-in page.
async function signedIn(login: string, id = 1): Promise<Browser> {
  githubLogin = login;
  githubId = id;
  const browser = new Browser();
  await browser.submit(await browser.open("/sign-in"));
  await joinFirstSpace();
  return browser;
}

// Puts everybody who signed in so far in the first space.
async function joinFirstSpace(): Promise<void> {
  await db.execute(sql`insert into space_members (space_id, user_id) select 1, id from users on conflict do nothing`);
  await db.execute(sql`insert into space_roles (space_id, user_id, role) select 1, id, unnest(array['writes', 'approves', 'builds', 'administers']) from users on conflict do nothing`);
}

// An MCP client using the MCP SDK's OAuth flow; it keeps what the flow gives it in memory.
class TestOAuthClient implements OAuthClientProvider {
  redirectUrl = "http://127.0.0.1:33418/callback";
  clientMetadata = { client_name: "Test Agent", redirect_uris: [this.redirectUrl], grant_types: ["authorization_code", "refresh_token"], response_types: ["code"], token_endpoint_auth_method: "none" };
  authorizationUrl?: URL;
  private info?: Awaited<ReturnType<OAuthClientProvider["clientInformation"]>>;
  private saved?: Awaited<ReturnType<OAuthClientProvider["tokens"]>>;
  private verifier = "";
  private discovery?: OAuthDiscoveryState;
  clientInformation = () => this.info;
  saveClientInformation = (info: typeof this.info) => void (this.info = info);
  tokens = () => this.saved;
  saveTokens = (tokens: typeof this.saved) => void (this.saved = tokens);
  redirectToAuthorization = (url: URL) => void (this.authorizationUrl = url);
  saveCodeVerifier = (verifier: string) => void (this.verifier = verifier);
  codeVerifier = () => this.verifier;
  saveDiscoveryState = (state: OAuthDiscoveryState) => void (this.discovery = state);
  discoveryState = () => this.discovery;
}

function mcpTransport(provider: OAuthClientProvider) {
  return new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { authProvider: provider, fetch: async (input, init) => hosted(new Request(input, init)) });
}

// Starts the MCP client's authorization as an MCP client does: the 401 names the protected resource metadata, which
// leads to the authorization server; the client registers itself and sends the person's browser to authorize.
async function startAuthorization(browser: Browser, provider: TestOAuthClient): Promise<{ page: Response; transport: StreamableHTTPClientTransport }> {
  const transport = mcpTransport(provider);
  await expect(new Client({ name: "test", version: "0.0.0" }).connect(transport)).rejects.toThrow(UnauthorizedError);
  return { page: await browser.open(provider.authorizationUrl!.pathname + provider.authorizationUrl!.search), transport };
}

// Allows the client on the consent page, hands the code back to the client, and connects with its token.
async function allow(browser: Browser, consent: Response, provider: TestOAuthClient, transport: StreamableHTTPClientTransport): Promise<Client> {
  // Every space of the person.
  const spaces = [...(await consent.clone().text()).matchAll(/name="space" value="(\d+)"/g)].map((m): [string, string] => ["space", m[1]!]);
  const back = await browser.submit(consent, { name: "accept", value: "true" }, spaces);
  await transport.finishAuth(new URL(back.headers.get("location")!).searchParams);
  const client = declare(new Client({ name: "test", version: "0.0.0" }));
  await client.connect(mcpTransport(provider));
  return client;
}

async function tool(client: Client, name: string, args: Record<string, unknown>) {
  return (await client.callTool({ name, arguments: args })).structuredContent as Record<string, unknown>;
}

describe("sign-in on the Workers entry", () => {
  it("refuses every route to a request without a session or token, except the sign-in routes (fitness function)", async () => {
    const { id } = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Pending." });
    const routes = [...new Set(createApp({ db, log: failOnLog, signIn: config, githubActionsKeys }).routes.map((r) => `${r.method} ${r.path}`))];
    // Every other route, including any added later, must refuse. A route that may answer anyone joins this list.
    const open = [
      "GET /sign-in",
      "POST /sign-in/github",
      "GET /.well-known/oauth-protected-resource/mcp",
      "GET /.well-known/oauth-authorization-server/api/auth",
      "GET /api/auth/callback/github",
      "GET /api/auth/oauth2/authorize",
      "POST /api/auth/oauth2/register",
      "POST /api/auth/oauth2/token",
    ];
    expect(routes).toEqual(expect.arrayContaining(open));

    for (const route of routes.filter((r) => !open.includes(r))) {
      const [method, path] = route.split(" ") as [string, string];
      for (const m of method === "ALL" ? ["GET", "POST"] : [method]) {
        const response = await hosted(new Request(origin + path.replace(":id", id).replaceAll("*", "anything"), { method: m, headers: { origin }, redirect: "manual" }));
        const refusal = { route: `${m} ${path}`, status: response.status, location: response.headers.get("location")?.split("?")[0], challenge: response.headers.get("www-authenticate") };
        if (path === "/status-evidence") {
          expect(refusal).toEqual({ ...refusal, status: 401, location: undefined });
        } else if (path === "/mcp") {
          expect(refusal).toEqual({ ...refusal, status: 401, challenge: `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource/mcp"` });
        } else {
          expect(refusal).toEqual({ ...refusal, status: 303, location: "/sign-in", challenge: null });
        }
      }
    }
    expect((await getRule(db, id)).status).toBe("pending");
  });

  it("rate-limits every route anyone can call, and no other route", async () => {
    const app = createApp({ db, log: failOnLog, signIn: config, githubActionsKeys, limitOpenRoutes: async () => false });
    const open = [
      ["GET", "/.well-known/oauth-protected-resource/mcp"],
      ["GET", "/.well-known/oauth-authorization-server/api/auth"],
      ["GET", "/api/auth/callback/github"],
      ["GET", "/api/auth/oauth2/authorize"],
      ["POST", "/api/auth/oauth2/register"],
      ["POST", "/api/auth/oauth2/token"],
      ["POST", "/sign-in/github"],
      ["GET", "/join?token=abc"],
      ["POST", "/status-evidence"],
    ];
    for (const [method, path] of open) {
      const response = await app.fetch(new Request(origin + path!, { method, headers: { origin } }));
      expect({ path, status: response.status }).toEqual({ path, status: 429 });
      expect(response.headers.get("retry-after")).toBe("60");
      if (/^\/(sign-in|join)/.test(path!)) expect(await response.text()).toContain("<title>Too many requests");
    }
    const limited = vi.fn(async () => false);
    const signInPage = await createApp({ db, log: failOnLog, signIn: config, limitOpenRoutes: limited }).fetch(new Request(`${origin}/sign-in`));
    expect(signInPage.status).toBe(200);
    expect(limited).not.toHaveBeenCalled();
  });

  it("finishes Better Auth's start-up before refusing, so closing the database after a 429 logs nothing", async () => {
    const client = new pg.Client(clientConfig());
    await client.connect();
    const logs: string[] = [];
    const app = createApp({ db: createDb(client), log: (event) => logs.push(event), signIn: config, limitOpenRoutes: async () => false });

    const response = await app.fetch(new Request(`${origin}/api/auth/oauth2/register`, { method: "POST", headers: { origin } }));
    await client.end();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(response.status).toBe(429);
    expect(logs).toEqual([]);
  });

  it("signs the PO in with GitHub on an MCP client's request; the client then calls tools, and approvals and the agent's own actions record the GitHub login", async () => {
    const browser = new Browser();
    const provider = new TestOAuthClient();
    const { page: signIn, transport } = await startAuthorization(browser, provider);
    expect(new URL(browser.url).pathname).toBe("/sign-in");

    await browser.submit(signIn);
    await joinFirstSpace();
    const consent = await browser.open(browser.url.slice(origin.length));
    const consentPage = await consent.clone().text();
    expect(consentPage).toContain("<h1>Allow Test Agent to use Rulark?</h1>");
    expect(consentPage).toContain("An app that calls itself Test Agent asks to use Rulark as you, Beto.");
    expect(consentPage).toContain("<b>127.0.0.1:33418</b>");

    const agent = await allow(browser, consent, provider, transport);
    const { id } = await tool(agent, "create_rule", { product: "SHOP", area: "Rules", sentence: "Only a person approves a Rule." });
    const approved = await browser.submit(await browser.open(`/rules/${id}`));
    expect(await approved.text()).toContain(`${id} v1 is approved.`);
    expect(await tool(agent, "get_rule", { id })).toMatchObject({ approved: { number: 1, approvedBy: "Beto" } });
    expect(await tool(agent, "take_delta", { id, version: 1 })).toMatchObject({ takes: [{ takenBy: "Beto" }] });

    // Text that a server which encrypts stored.
    const stored = await reachOf(db, { login: "Beto", userId: null }, "web", { masterKey, sealing: true }).own((space) => space.createRule({ product: "SHOP", area: "Rules", sentence: "Stored encrypted." }));
    expect(await tool(agent, "get_rule", { id: stored.id })).toMatchObject({ pending: { sentence: "Stored encrypted." } });
    expect(await (await browser.open(`/rules/${stored.id}`)).text()).toContain("Stored encrypted.");
  });

  it("lets the person download their data, with the agents they allowed (RULARK-219)", async () => {
    const browser = await signedIn("Beto");
    const provider = new TestOAuthClient();
    const { page: consent, transport } = await startAuthorization(browser, provider);
    const agent = await allow(browser, consent, provider, transport);
    await agent.callTool({ name: "list_products", arguments: {} });

    const data = await browser.open("/account/data.json");
    expect(data.headers.get("content-disposition")).toBe('attachment; filename="rulark-Beto.json"');
    expect(await data.json()).toMatchObject({ profile: { githubLogin: "Beto" }, agents: [{ name: "Test Agent" }] });
  });

  it("deletes the account only from the emailed link, and refuses the agent afterwards (RULARK-218 v2)", async () => {
    const browser = await signedIn("Beto");
    const provider = new TestOAuthClient();
    const { page: consent, transport } = await startAuthorization(browser, provider);
    const agent = await allow(browser, consent, provider, transport);
    expect((await agent.listTools()).tools.filter((t) => /account/i.test(t.name))).toEqual([]);
    // Someone else stays in the first space and administers it.
    await db.execute(sql`insert into users (id, name, email, github_login) values ('ana', 'Ana', 'ana@example.com', 'Ana')`);
    await joinFirstSpace();

    expect(await (await browser.submit(await browser.open("/account/delete"))).text()).toContain("Check your email");
    const link = new URL(/https:\S+/.exec(sent[0]!.text)![0]);
    expect(sent[0]!.to).toBe("beto@example.com");

    await db.execute(sql`insert into verifications (id, identifier, value, expires_at) select 'code', 'code', '{"userId":"' || id || '"}', now() + interval '1 hour' from users where github_login = 'Beto'`);
    const confirm = await browser.open(link.pathname + link.search);
    // A session that ended comes back to the same link, and is told that nothing was changed.
    const signedOut = await hosted(new Request(`${origin}/account/delete/confirm`, { method: "POST", headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: link.searchParams.get("token")! }).toString() }));
    expect(new URL(signedOut.headers.get("location")!, origin).searchParams.get("next")).toBe(link.pathname + link.search);
    expect(await confirm.clone().text()).toContain("Everything in your spaces");
    expect(await db.select().from(users)).toHaveLength(2);
    const done = await browser.submit(confirm);

    expect(await done.text()).toContain("Your account was deleted.");
    expect((await db.select().from(users)).map((u) => u.githubLogin)).toEqual(["Ana"]);
    expect((await db.execute(sql`select 1 from verifications where id = 'code'`)).rows).toEqual([]);
    expect((await db.execute(sql`select 1 from spaces`)).rows).toHaveLength(1);
    expect((await browser.open("/account")).status).toBe(200);
    expect(browser.url).toContain("/sign-in");
    await expect(agent.callTool({ name: "list_products", arguments: {} })).rejects.toThrow();
  });

  it("keeps the emailed link to delete a space through sign-in, and opens its confirmation (RULARK-054 v3)", async () => {
    const browser = await signedIn("Beto");
    await browser.submit(await browser.open("/spaces/1/delete", { method: "POST", headers: { origin, "content-type": "application/x-www-form-urlencoded" } }));
    const link = new URL(/https:\S+/.exec(sent[0]!.text)![0]);
    browser.cookies.clear();

    const signIn = await browser.open(link.pathname + link.search);
    const page = await (await browser.submit(signIn)).text();

    expect(page).toContain("Schedule the deletion of Rulark");
  });

  it("refuses the only administrator of a space, alone in it or not (RULARK-218 v2)", async () => {
    const browser = await signedIn("Beto");

    const page = await (await browser.open("/account/delete")).text();

    expect(page).toContain("you are the only person who administers Rulark. Delete Rulark first: nobody else is a member.");
    expect(page).not.toContain('action="/account/delete"');
    const post = await browser.open("/account/delete", { method: "POST", headers: { origin, "content-type": "application/x-www-form-urlencoded" } });
    expect(post.status).toBe(422);
    expect(sent).toEqual([]);
  });

  it("refuses at the confirmation a person who became the only administrator of a shared space since asking (RULARK-218 v2)", async () => {
    const browser = await signedIn("Beto");
    await db.execute(sql`insert into users (id, name, email) values ('ana', 'Ana', 'ana@example.com')`);
    await joinFirstSpace();
    await browser.submit(await browser.open("/account/delete"));
    const link = new URL(/https:\S+/.exec(sent[0]!.text)![0]);
    const confirm = await browser.open(link.pathname + link.search);
    await db.execute(sql`delete from space_roles where user_id = 'ana'`);

    const refused = await (await browser.submit(confirm)).text();

    expect(refused).toContain("Give the Administers role to someone else in Rulark, or delete the space.");
    expect(refused).toContain('href="/settings/space?space=1"');
    expect(await db.select().from(users)).toHaveLength(2);
  });

  it("sends the MCP client back with access_denied when the PO denies it", async () => {
    const browser = await signedIn("Beto");
    const { page: consent } = await startAuthorization(browser, new TestOAuthClient());

    const back = await browser.submit(consent, { name: "accept", value: "false" });
    const callback = new URL(back.headers.get("location")!);
    expect(`${callback.origin}${callback.pathname}`).toBe("http://127.0.0.1:33418/callback");
    expect(callback.searchParams.get("error")).toBe("access_denied");
    expect(callback.searchParams.get("code")).toBe(null);
  });

  it("says so when Better Auth refuses the authorization request on the consent page", async () => {
    const browser = await signedIn("Beto");
    const refused = await browser.open("/consent", {
      method: "POST",
      headers: { origin, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ accept: "true", oauth_query: "client_id=x&ba_param=client_id&ba_param=ba_param&sig=forged" }).toString(),
    });

    expect(refused.status).toBe(400);
    expect(await refused.text()).toContain("Rulark could not continue this request; it may have expired. Start again from the app that sent you here.");

    // A consent link naming an unknown client or a malformed return address is refused the same way, not logged as a fault.
    for (const [clientId, redirectUri] of [["unknown", "http://127.0.0.1/cb"], ["unknown", "not a url"]]) {
      const link = new URLSearchParams({ client_id: clientId!, redirect_uri: redirectUri!, ba_param: "client_id", sig: "forged" });
      const page = await browser.open(`/consent?${link}`);
      expect(page.status).toBeGreaterThanOrEqual(400);
      expect(page.status).toBeLessThan(500);
      expect(await page.text()).toContain("Rulark could not continue this request");
    }
  });

  it("brings the person back to the page they asked for, and never to another site", async () => {
    const { id } = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Pending." });
    const signInFrom = async (path: string) => {
      const browser = new Browser();
      await browser.submit(await browser.open(path));
      return browser.url;
    };
    expect(await signInFrom(`/rules/${id}?q=pending+rules&questions=open`)).toBe(`${origin}/rules/${id}?q=pending+rules&questions=open`);
    for (const path of [`/rules/${id}?product=SHOP`, "/products", "/settings/space?space=2"]) expect(await signInFrom(path)).toBe(origin + path);
    for (const q of ["a*b", "a/b: 'c'", "ação & 50%"]) {
      const path = `/?${new URLSearchParams({ q })}`;
      expect(await signInFrom(path)).toBe(origin + path);
    }
    for (const next of ["https://evil.example/", "//evil.example/", "/\\evil.example", "/.//evil.example", "/api/auth/callback/github"]) {
      expect(await signInFrom(`/sign-in?${new URLSearchParams({ next })}`)).toBe(`${origin}/`);
    }
  });

  it("says nothing was saved when a form arrives after the session ended, and goes back to its Rule or to the list", async () => {
    const { id } = await createRule(db, { product: "SHOP", area: "Rules", sentence: "Pending." });
    const browser = await signedIn("Beto");
    const page = await browser.open(`/rules/${id}?q=pending`);
    browser.cookies.clear();
    const signIn = await browser.submit(page);
    expect(await signIn.clone().text()).toContain("Your session ended before Rulark could save. Nothing was changed.");
    expect((await getRule(db, id)).status).toBe("pending");
    await browser.submit(signIn);
    expect(browser.url).toBe(`${origin}/rules/${id}?q=pending`);

    browser.cookies.clear();
    const headers = { origin, "content-type": "application/x-www-form-urlencoded" };
    const again = await browser.open("/archive", { method: "POST", headers, body: `id=${id}&text=Why&q=pending` });
    expect(await again.clone().text()).toContain("Your session ended before Rulark could save. Nothing was changed.");
    expect((await getRule(db, id)).place).toBe("active");
    await browser.submit(again);
    expect(browser.url).toBe(`${origin}/?q=pending`);

    browser.cookies.clear();
    await browser.submit(await browser.open("/products/SHOP", { method: "POST", headers, body: "name=Books" }));
    expect(browser.url).toBe(`${origin}/settings/products/SHOP`);

    // The form that registers goes back to the space it was for.
    browser.cookies.clear();
    await browser.submit(await browser.open("/products", { method: "POST", headers, body: "space=1&name=Mail&prefix=MAIL" }));
    expect(browser.url).toBe(`${origin}/settings/new-product?space=1`);

    // So do the forms that rename and create a space.
    for (const [form, back] of [["/spaces/1/name", "/settings/space?space=1"], ["/spaces", "/spaces/new"]] as const) {
      browser.cookies.clear();
      await browser.submit(await browser.open(form, { method: "POST", headers, body: "name=Acme" }));
      expect(browser.url).toBe(`${origin}${back}`);
    }
  });

  // Only on Node: the Workers project cannot give the pg client of the Worker its socket (test/env.workers.ts).
  it.skipIf(navigator.userAgent === "Cloudflare-Workers")("takes no fourth person in a space of Rulark Cloud, through its own Worker (CLOUD-035)", async () => {
    await signedIn("Ana");
    const [ana] = await db.select({ id: users.id }).from(users);
    await db.execute(sql`insert into users (id, name, email) values ('b', 'B', 'b@example.com'), ('c', 'C', 'c@example.com')`);
    await db.execute(sql`insert into space_members (space_id, user_id) values (1, 'b'), (1, 'c')`);
    const { token } = await makeInvite(db, 1, { roles: [], products: null, email: null, by: ana!.id });
    config.allowedGithubIds = new Set(["1", "2"]);
    githubLogin = "Bruno";
    githubId = 2;
    const browser = new Browser();
    await browser.submit(await browser.open(`/join?token=${token}`));
    // Rulark Cloud asks for a confirmed email address before anything else (CLOUD-028).
    await confirm(db, "2", "bruno@example.com");
    const env = {
      BETTER_AUTH_URL: origin,
      BETTER_AUTH_SECRET: config.secret,
      GITHUB_CLIENT_ID: config.github.clientId,
      GITHUB_CLIENT_SECRET: config.github.clientSecret,
      ALLOWED_GITHUB_IDS: "1,2",
      RULARK_MASTER_KEY: masterKey,
      HYPERDRIVE: clientConfig(),
      RATE_LIMIT_OPEN_ROUTES: { limit: async () => ({ success: true }) },
    };
    const headers = { cookie: [...browser.cookies].map(([k, v]) => `${k}=${v}`).join("; "), origin, "content-type": "application/x-www-form-urlencoded" };
    const closing: Promise<unknown>[] = [];
    const response = await cloud.fetch(new Request(`${origin}/join`, { method: "POST", headers, body: `token=${token}` }), env as unknown as Env, { waitUntil: (p) => void closing.push(p) });
    await Promise.all(closing);
    expect(await response.text()).toContain("This space is full: it takes at most 3 people.");
  });

  it("keeps an invite through GitHub's sign-in, without its token in an address or in the database (RULARK-046 v2)", async () => {
    await signedIn("Ana");
    const [ana] = await db.select({ id: users.id }).from(users);
    const { token, space } = await makeInvite(db, 1, { roles: ["builds"], products: null, email: null, by: ana!.id });
    config.allowedGithubIds = new Set(["1", "2"]);
    githubLogin = "Bruno";
    githubId = 2;
    const browser = new Browser();
    const signIn = await browser.open(`/join?token=${token}`);
    expect(browser.url).toBe(`${origin}/sign-in?next=%2Fjoin`);
    expect(await signIn.clone().text()).not.toContain(token);
    const github = await hosted(new Request(`${origin}/sign-in/github`, { method: "POST", headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: "next=/join" }));
    expect(github.status).toBe(303);
    const { rows } = await db.execute(sql`select value from verifications`);
    expect(rows).not.toEqual([]);
    expect(JSON.stringify(rows)).not.toContain(token);
    const page = await browser.submit(signIn);
    expect(browser.url).toBe(`${origin}/join`);
    expect(await (await browser.submit(page)).text()).toContain(`You joined ${space}`);
    expect(browser.cookies.has(INVITE_COOKIE)).toBe(false);
    expect(await (await browser.open("/members")).text()).toContain("Bruno (you)");
  });

  it("signs out: the page offers it, and the session then opens nothing", async () => {
    const browser = await signedIn("Beto");
    expect(await (await browser.open("/")).text()).toContain('action="/sign-out"');
    const before = new Map(browser.cookies);
    await browser.open("/sign-out", { method: "POST", headers: { origin } });
    expect(browser.url).toBe(`${origin}/sign-in`);
    browser.cookies = before;
    await browser.open("/");
    expect(browser.url).toBe(`${origin}/sign-in`);
  });

  it("lets a refused person choose another GitHub account, instead of GitHub signing in the same one again", async () => {
    const response = await hosted(new Request(`${origin}/sign-in/github`, { method: "POST", headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: "account=choose" }));
    expect(new URL(response.headers.get("location")!).searchParams.get("prompt")).toBe("select_account");
    expect(await (await hosted(new Request(`${origin}/sign-in?error=LOGIN_NOT_ALLOWED`))).text()).toContain('name="account" value="choose"');
  });

  it("serves the fonts the pages name to anyone, for good, without a database", async () => {
    const css = await (await hosted(new Request(`${origin}/sign-in`))).text();
    const files = [...css.matchAll(/url\((\/fonts\/[^)]+)\)/g)].map((m) => m[1]!);
    expect(files).toHaveLength(3);
    for (const file of files) {
      const font = await worker.fetch(new Request(origin + file), {} as Env, { waitUntil: () => {} });
      expect({ type: font.headers.get("content-type"), cache: font.headers.get("cache-control") }).toEqual({ type: "font/woff2", cache: "public, max-age=31536000, immutable" });
      expect(new TextDecoder().decode((await font.arrayBuffer()).slice(0, 4))).toBe("wOF2");
    }
  });

  it("CLOUD-001 v1: shows a visitor the home page, without a database", async () => {
    // Links shared on other sites arrive with parameters of their own.
    for (const path of ["/", "/?utm_source=newsletter"]) {
      const response = await visit(path);
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toContain("<title>Rulark: what does your product do today?");
      expect(html).toContain(`claude mcp add --transport http rulark ${origin}/mcp`);
      expect(html).toContain(`codex mcp add rulark --url ${origin}/mcp`);
    }
  });

  it("CLOUD-013 v1: says on the home page that Rulark is in alpha, unreleased and still changing", async () => {
    const html = await (await visit("/")).text();
    expect(html).toContain('<span class="stage">alpha</span>');
    expect(html).toContain("Rulark is in alpha: no version has been released yet, and how it works can still change.");
  });

  it("CLOUD-001 v1: shows a signed-in person the list of Rules at the same address", async () => {
    const browser = await signedIn("Beto");
    const cookie = [...browser.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    await expect(visit("/", { headers: { cookie } })).rejects.toThrow(DATABASE_ASKED);
    expect(await (await browser.open("/")).text()).toContain("No Rules yet");
  });

  it("CLOUD-001 v1: asks a visitor to sign in for the link of a Rule or of a filtered list", async () => {
    for (const path of ["/rules/SHOP-001", "/?q=refund", "/?product=SHOP", "/?questions=open"]) {
      await expect(visit(path)).rejects.toThrow(DATABASE_ASKED);
      expect((await hosted(new Request(origin + path))).headers.get("location")).toBe(`/sign-in?${new URLSearchParams({ next: path })}`);
    }
  });

  it("CLOUD-001 v1: keeps the search of a link that repeats a filter, before and after sign-in", async () => {
    await expect(visit("/?q=refund&q=")).rejects.toThrow(DATABASE_ASKED);
    const browser = new Browser();
    const signInPage = await browser.open("/?q=refund&q=");
    expect(browser.url).toBe(`${origin}/sign-in?${new URLSearchParams({ next: "/?q=refund" })}`);
    await browser.submit(signInPage);
    expect(browser.url).toBe(`${origin}/?q=refund`);
    expect(await (await (await signedIn("Beto")).open("/?q=refund&q=")).text()).toContain('value="refund"');
  });

  it("CLOUD-001 v1: asks a visitor of a user's own instance to sign in", async () => {
    await expect(visit("/", {}, worker)).rejects.toThrow(DATABASE_ASKED);
    expect((await hosted(new Request(`${origin}/`))).headers.get("location")).toBe("/sign-in");
  });

  it("starts GitHub sign-in from the home page, and leads to the list of Rules", async () => {
    const browser = new Browser();
    const page = await browser.submit(await visit("/"));
    expect(browser.url).toBe(`${origin}/`);
    expect(await page.text()).toContain('action="/sign-out"');
  });

  it("logs a database fault in the sign-in check once and shows the error page (OBSERVABILITY.md §3)", async () => {
    const browser = await signedIn("Beto");
    const closed = new pg.Client(clientConfig());
    await closed.connect();
    await closed.end();
    const logs: string[] = [];
    const app = createApp({ db: createDb(closed), log: (event) => logs.push(event), signIn: config });

    const cookie = [...browser.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const response = await app.fetch(new Request(`${origin}/`, { headers: { cookie, accept: "text/html" } }));

    expect(response.status).toBe(500);
    expect(await response.text()).toContain("Something went wrong");
    expect(logs.filter((event) => event === "web.request_failed")).toHaveLength(1);
  });

  it("refuses a GitHub account off the allowlist with a clear page, and keeps no account for it, even when it now holds an allowed account's old login (RULARK-003 v1)", async () => {
    for (const [login, id] of [["stranger", 2], ["Beto", 3]] as const) {
      githubLogin = login;
      githubId = id;
      const browser = new Browser();
      const refused = await browser.submit(await browser.open("/sign-in"));

      expect(refused.status).toBe(403);
      expect(await refused.text()).toContain("Your GitHub account is not on this Rulark&#39;s allowlist, so Rulark did not let you in.");
      expect(await db.select({ login: users.githubLogin }).from(users)).toEqual([]);
      expect((await browser.open("/")).status).toBe(200);
      expect(new URL(browser.url).pathname).toBe("/sign-in");
    }
  });

  it("keeps an allowed account in after it renames its GitHub login, under the new login", async () => {
    await signedIn("Beto");
    const renamed = await signedIn("Beto-renamed");

    const page = await renamed.open("/");
    expect(page.status).toBe(200);
    expect(await db.select({ login: users.githubLogin }).from(users)).toEqual([{ login: "Beto-renamed" }]);
  });

  it("refuses an account taken off the allowlist after it signed in, on the web and through MCP (RULARK-003 v1)", async () => {
    const browser = await signedIn("Beto");
    const provider = new TestOAuthClient();
    const { page: consent, transport } = await startAuthorization(browser, provider);
    const agent = await allow(browser, consent, provider, transport);

    config.allowedGithubIds = new Set(["99"]);
    const page = await browser.open("/");
    expect(page.status).toBe(403);
    expect(await page.text()).toContain("Your GitHub account is not on this Rulark&#39;s allowlist");
    await expect(agent.listTools()).rejects.toThrow("This GitHub account is not on Rulark's allowlist.");
  });
});

describe("the former URL, after Rulark moved", () => {
  it("keeps connected agents working and lets new ones connect, with links to the current URL", async () => {
    const connect = async () => {
      const browser = new Browser();
      const provider = new TestOAuthClient();
      const { page: signIn, transport } = await startAuthorization(browser, provider);
      await browser.submit(signIn);
      await joinFirstSpace();
      return allow(browser, await browser.open(browser.url.slice(browser.url.indexOf("/consent"))), provider, transport);
    };
    const before = await connect();

    movedTo = "https://new.test";
    const { id } = await tool(before, "create_rule", { product: "SHOP", area: "Rules", sentence: "Pending." });
    expect(await tool(before, "get_rule", { id })).toMatchObject({ url: `https://new.test/rules/${id}` });

    const after = await connect();
    expect(await tool(after, "get_rule", { id })).toMatchObject({ url: `https://new.test/rules/${id}` });
  });

  it("redirects its pages to the same page at the current URL", async () => {
    movedTo = "https://new.test";
    for (const path of ["/rules/SHOP-001?q=pending+rules", "/sign-in?next=%2Fproducts", "//evil.example/"]) {
      const response = await hosted(new Request(origin + path));
      expect({ status: response.status, location: response.headers.get("location") }).toEqual({ status: 302, location: `https://new.test${path}` });
    }
    // The Worker itself redirects before it needs the database.
    const env = { BETTER_AUTH_URL: movedTo, FORMER_URL: origin, BETTER_AUTH_SECRET: "s", GITHUB_CLIENT_ID: "c", GITHUB_CLIENT_SECRET: "s", ALLOWED_GITHUB_IDS: "1", RULARK_MASTER_KEY: "test-master-key-not-for-production" } as Env;
    const redirect = await worker.fetch(new Request(`${origin}/products`), env, { waitUntil: () => {} });
    expect({ status: redirect.status, location: redirect.headers.get("location") }).toEqual({ status: 302, location: "https://new.test/products" });
    expect(new URL((await hosted(new Request("https://new.test/"))).headers.get("location")!, "https://new.test").href).toBe("https://new.test/sign-in");
  });

  it("redirects a visitor to the home page at the current URL, instead of showing it at the former one", async () => {
    movedTo = "https://new.test";
    const response = await visit("/");
    expect({ status: response.status, location: response.headers.get("location") }).toEqual({ status: 302, location: "https://new.test/" });
  });
});

it("keeps the former URL as the base URL of CI evidence sent there, after Rulark moved", () => {
  const request = new Request(`${origin}/status-evidence`, { method: "POST" });
  expect(atRequestedUrl(request, { ...config, baseUrl: "https://new.test" }, origin)).toMatchObject({ baseUrl: origin });
});

describe("the spaces an agent reaches", () => {
  // Ana is in the first space, Rulark, and in Labs, which has the product Kite.
  async function anaInTwoSpaces() {
    const browser = await signedIn("Ana");
    const [{ id }] = (await db.execute<{ id: string }>(sql`select id from users`)).rows as [{ id: string }];
    await registerInLabs(id);
    return browser;
  }
  async function registerInLabs(userId: string) {
    const { rows } = await db.execute<{ id: number }>(sql`select rulark_create_space('Labs', ${userId}) as id`);
    await inReadableSpace(db, rows[0]!.id, async (tx) => {
      await registerProduct(tx, { name: "Kite", prefix: "KITE" });
      await createRule(tx, { product: "KITE", area: "Wind", sentence: "Kites fly." });
    });
  }
  // Allows a new agent with these spaces ticked.
  async function agentWith(browser: Browser, spaces: number[]) {
    const provider = new TestOAuthClient();
    const { page, transport } = await startAuthorization(browser, provider);
    const back = await browser.submit(page, { name: "accept", value: "true" }, spaces.map((id): [string, string] => ["space", String(id)]));
    await transport.finishAuth(new URL(back.headers.get("location")!).searchParams);
    const client = declare(new Client({ name: "test", version: "0.0.0" }));
    await client.connect(mcpTransport(provider));
    return { client, provider };
  }
  const said = async (client: Client, id: string) => JSON.stringify((await client.callTool({ name: "get_rule", arguments: { id } })).content);

  it("reaches only the ticked spaces, and answers for the others as for a Rule that does not exist (RULARK-029 v1)", async () => {
    const ana = await anaInTwoSpaces();
    await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Refunds take 5 days." });
    const { client } = await agentWith(ana, [1]);
    expect(await said(client, "SHOP-001")).toContain("Refunds take 5 days.");
    expect(await said(client, "KITE-001")).toContain("KITE-001 does not exist.");
  });

  it("does not reach a space the person joined after authorizing it (RULARK-029 v1)", async () => {
    const ana = await signedIn("Ana");
    const { client } = await agentWith(ana, [1]);
    const [{ id }] = (await db.execute<{ id: string }>(sql`select id from users`)).rows as [{ id: string }];
    await registerInLabs(id);
    expect(await said(client, "KITE-001")).toContain("KITE-001 does not exist.");
  });

  it("does not reach again a space the person was removed from and came back to, until authorized again (RULARK-029 v1)", async () => {
    const ana = await signedIn("Ana");
    const [{ id }] = (await db.execute<{ id: string }>(sql`select id from users`)).rows as [{ id: string }];
    const { id: globex, person } = await newSpace(db, "Globex", "bruno");
    const join = () => db.execute(sql`insert into space_members (space_id, user_id) values (${globex}, ${id})`);
    await join();
    await agentWith(ana, [1, globex]);
    const [{ client }] = (await db.execute<{ client: string }>(sql`select client_id as client from oauth_consents`)).rows as [{ client: string }];
    await removeMember(db, globex, { member: id, by: person.userId! });
    await join();
    expect(await reachedSpaces(db, id, client)).toEqual([1]);
  });

  it("authorizes no agent with no space ticked, or with a space of someone else", async () => {
    const ana = await signedIn("Ana");
    const { page } = await startAuthorization(ana, new TestOAuthClient());
    const refused = await ana.submit(page, { name: "accept", value: "true" }, [["space", "999"]]);
    expect(refused.status).toBe(422);
    expect(await refused.text()).toContain("Tick at least one space, or deny the access.");
    expect((await db.execute(sql`select 1 from oauth_consents`)).rows).toEqual([]);
  });

  it("refuses a token issued before the person allowed the agent, such as one from before a cancellation", async () => {
    await agentWith(await signedIn("Ana"), [1]);
    const [consent] = (await db.execute<{ user: string; client: string }>(sql`select user_id as user, client_id as client from oauth_consents`)).rows;
    const now = Math.floor(Date.now() / 1000);
    expect(await agentAllowed(db, consent!.user, consent!.client, now)).toBe(true);
    expect(await agentAllowed(db, consent!.user, consent!.client, now - 60)).toBe(false);
  });

  it("refuses the next call of a canceled agent, and of one authorized before spaces were ticked", async () => {
    const ana = await signedIn("Ana");
    const { client } = await agentWith(ana, [1]);
    const listed = await (await ana.open("/agents")).text();
    expect(listed).toMatch(/Test Agent[^]*Uses: Rulark[^]*Allowed on/);
    await ana.submit(await ana.open("/agents"), undefined);
    await expect(client.callTool({ name: "list_products", arguments: {} })).rejects.toThrow();
    const old = await agentWith(ana, [1]);
    await db.execute(sql`delete from agent_spaces`);
    await expect(old.client.callTool({ name: "list_products", arguments: {} })).rejects.toThrow();
    expect((await db.execute(sql`select 1 from oauth_consents`)).rows).toEqual([]);
  });
});

// Blocks of the operator, in a block of its own: in the Workers runtime every test file shares one top level.
describe("what the operator blocks", () => {
  async function anaWithAgent() {
    const browser = await signedIn("Ana");
    const provider = new TestOAuthClient();
    const { page, transport } = await startAuthorization(browser, provider);
    return { ana: browser, agent: await allow(browser, page, provider, transport) };
  }
  const form = (body: string) => ({ method: "POST", headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body });

  it("refuses a blocked person everywhere, from the next request, and keeps their roles for when they are unblocked (RULARK-034 v3)", async () => {
    const { ana, agent } = await anaWithAgent();
    expect(await setPersonBlocked(db, "ana", true)).toBe(true);
    const page = await ana.open("/");
    expect(page.status).toBe(403);
    expect(await page.text()).toContain("The operator of this Rulark blocked your account.");
    const sent = await ana.open("/products", form("name=Mail&prefix=MAIL"));
    expect(await sent.text()).toContain('role="status"');
    await expect(agent.callTool({ name: "list_products", arguments: {} })).rejects.toThrow();
    await setPersonBlocked(db, "Ana", false);
    expect((await ana.open("/members")).status).toBe(200);
    expect(await tool(agent, "list_products", {})).toBeTruthy();
    expect(await setPersonBlocked(db, "nobody", true)).toBe(false);
    // Signing out stays open while blocked.
    await setPersonBlocked(db, "Ana", true);
    await ana.open("/sign-out", form(""));
    await setPersonBlocked(db, "Ana", false);
    await ana.open("/members");
    expect(ana.url).toContain("/sign-in");
  });

  it("lets a blocked person take their data, and delete their account unless they are the only administrator of a space (RULARK-034 v3)", async () => {
    const browser = await signedIn("Ana");
    await setPersonBlocked(db, "Ana", true);

    const home = await (await browser.open("/")).text();
    expect(home).toContain('href="/account/data.json"');
    expect(home).toContain('href="/account/delete"');
    expect((await browser.open("/account/data.json")).headers.get("content-disposition")).toContain("rulark-Ana.json");
    expect(await (await browser.open("/account")).text()).not.toContain("All Rules</a>");
    const refused = await (await browser.open("/account/delete")).text();
    expect(refused).toContain("While your account is blocked, you cannot hand over or delete Rulark.");
    expect(refused).not.toContain('href="/settings/space"');

    // Someone else administers the space too.
    await db.execute(sql`insert into users (id, name, email) values ('bruno', 'Bruno', 'bruno@example.com')`);
    await joinFirstSpace();
    await browser.submit(await browser.open("/account/delete"));
    const link = new URL(/https:\S+/.exec(sent[0]!.text)![0]);
    await browser.submit(await browser.open(link.pathname + link.search));

    expect((await db.select().from(users)).map((u) => u.id)).toEqual(["bruno"]);
  });

  it("shows and changes nothing of a blocked space, on the web and to agents, and gives it back as it was (RULARK-035 v3)", async () => {
    const { ana, agent } = await anaWithAgent();
    const { id } = (await tool(agent, "create_rule", { product: "SHOP", area: "Checkout", sentence: "Refunds take 5 days." })) as { id: string };
    expect(await setSpaceBlocked(db, "shop", true)).toBe("Rulark");
    for (const path of ["/", `/rules/${id}`, "/members", "/products"]) {
      const page = await ana.open(path);
      const html = await page.text();
      expect({ path, status: page.status }).toEqual({ path, status: 403 });
      expect(html).toContain("blocked the space Rulark");
      expect(html).not.toContain("Refunds take 5 days.");
    }
    const answer = await agent.callTool({ name: "get_rule", arguments: { id } });
    expect(answer.isError).toBe(true);
    expect(JSON.stringify(answer.content)).toContain("blocked the space Rulark");
    const renamed = await ana.open("/spaces/1/name", form("name=Other"));
    expect(renamed.status).toBe(403);
    const data = await (await ana.open("/account/data.json")).text();
    expect(data).toContain('"blocked": true');
    expect(data).not.toContain(id);

    // A person with another space works there meanwhile.
    const [{ user }] = (await db.execute<{ user: string }>(sql`select id as user from users`)).rows as [{ user: string }];
    await db.execute(sql`select rulark_create_space('Labs', ${user})`);
    expect((await ana.open("/members")).status).toBe(200);

    await setSpaceBlocked(db, "SHOP", false);
    expect(await (await ana.open(`/rules/${id}`)).text()).toContain("Refunds take 5 days.");
    expect((await db.execute(sql`select name from spaces where id = 1`)).rows).toEqual([{ name: "Rulark" }]);
    expect(await setSpaceBlocked(db, "NONE", true)).toBeUndefined();
  });
});

describe("rate-limit key", () => {
  it("keeps an IPv4 address whole and groups IPv6 addresses by their /64 network", () => {
    expect(rateLimitKey("203.0.113.7")).toBe("203.0.113.7");
    expect(rateLimitKey("2001:0DB8:0000:0001:aaaa:bbbb:cccc:dddd")).toBe("2001:db8:0:1::/64");
    expect(rateLimitKey("2001:db8:0:1::42")).toBe("2001:db8:0:1::/64");
    expect(rateLimitKey("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(rateLimitKey(null)).toBe("unknown");
  });
});

describe("Workers entry configuration", () => {
  const env: Env = {
    HYPERDRIVE: { connectionString: "postgres://unused" },
    RATE_LIMIT_OPEN_ROUTES: { limit: async () => ({ success: true }) },
    BETTER_AUTH_URL: "https://rulark.test/",
    BETTER_AUTH_SECRET: "test-secret",
    RULARK_MASTER_KEY: "test-master-key-not-for-production",
    GITHUB_CLIENT_ID: "test-github-client-id",
    GITHUB_CLIENT_SECRET: "test-github-client-secret",
    ALLOWED_GITHUB_IDS: " 1234, 5678 ,",
  };

  it("reads the allowlist of account ids and the URL without its trailing slash", () => {
    expect(signInConfig(env)).toEqual({
      baseUrl: "https://rulark.test",
      secret: "test-secret",
      github: { clientId: "test-github-client-id", clientSecret: "test-github-client-secret" },
      allowedGithubIds: new Set(["1234", "5678"]),
    });
  });

  it("refuses a configuration that lacks a sign-in setting", () => {
    expect(() => signInConfig({ ...env, BETTER_AUTH_SECRET: "", ALLOWED_GITHUB_IDS: " " })).toThrow(
      "Rulark's sign-in is not configured: BETTER_AUTH_SECRET, ALLOWED_GITHUB_IDS not set",
    );
  });

  it("sends email only with the binding and the address, and from that address", async () => {
    const sent: unknown[] = [];
    const EMAIL = { send: async (email: unknown) => sent.push(email) };
    for (const partial of [{ EMAIL }, { EMAIL_FROM: "no-reply@rulark.test" }]) expect(emailSender({ ...env, ...partial })).toBeUndefined();
    const email = { to: "lead@example.com", subject: "Hello", text: "Hello", html: "<p>Hello</p>" };
    await emailSender({ ...env, EMAIL, EMAIL_FROM: "no-reply@rulark.test" })!(email);
    expect(sent).toEqual([{ ...email, from: { email: "no-reply@rulark.test", name: "Rulark" } }]);
  });

  it("refuses a missing or short master key (RULARK-073 v2)", () => {
    for (const key of [undefined, "", "short"]) expect(() => encryptionConfig({ ...env, RULARK_MASTER_KEY: key })).toThrow("set RULARK_MASTER_KEY to at least 32 characters");
  });
});
