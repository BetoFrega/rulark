// A browser and an MCP client that sign in to a Rulark, with GitHub replaced by a stub at the network boundary.
import { Client, type OAuthClientProvider, type OAuthDiscoveryState, StreamableHTTPClientTransport, UnauthorizedError } from "@modelcontextprotocol/client";
import { expect } from "vitest";
import { declare } from "./mcp-client";

const RULARK = "https://rulark.test";
export { RULARK as origin };

export type Answer = (request: Request) => Promise<Response>;

// Answers Better Auth's calls to GitHub as GitHub would for the account that signs in.
export function stubGitHub(account: () => { id: number; login: string }, realFetch: typeof fetch): typeof fetch {
  return async (input, init) => {
    const url = new Request(input, init).url;
    const { id, login } = account();
    const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    if (url === "https://github.com/login/oauth/access_token") return json({ access_token: "gho_test", token_type: "bearer", scope: "read:user,user:email" });
    if (url === "https://api.github.com/user") return json({ id, login, name: login, email: `${login}@example.com`, avatar_url: "" });
    if (url === "https://api.github.com/user/emails") return json([{ email: `${login}@example.com`, primary: true, verified: true }]);
    if (["github.com", "api.github.com"].includes(new URL(url).hostname)) throw new Error(`unexpected GitHub call ${url}`);
    return realFetch(input, init);
  };
}

// A browser on Rulark: it keeps cookies and follows Rulark's redirects. Leaving Rulark for GitHub, it signs in
// and comes back through the callback; it stops at any other site and returns that response.
export class Browser {
  constructor(readonly answer: Answer, readonly origin = RULARK) {}

  cookies = new Map<string, string>();
  // The address of the page the browser shows.
  url = "";

  async open(path: string, init: RequestInit = {}): Promise<Response> {
    let response = await this.send(new URL(path, this.origin), init);
    for (let hops = 0; hops < 10 && response.status >= 300 && response.status < 400; hops++) {
      const next = new URL(response.headers.get("location")!, this.origin);
      if (next.origin === "https://github.com") {
        const callback = new URLSearchParams({ code: "test-code", state: next.searchParams.get("state")! });
        response = await this.send(new URL(`/api/auth/callback/github?${callback}`, this.origin), {});
      } else if (next.origin === this.origin) response = await this.send(next, {});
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
    return this.open(form[1]!, { method: "POST", headers: { origin: this.origin, "content-type": "application/x-www-form-urlencoded" }, body: fields.toString() });
  }

  private async send(url: URL, init: RequestInit): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("accept", "text/html");
    headers.set("sec-fetch-mode", "navigate");
    if (this.cookies.size) headers.set("cookie", [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; "));
    const response = await this.answer(new Request(url, { ...init, headers, redirect: "manual" }));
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

// An MCP client using the MCP SDK's OAuth flow; it keeps what the flow gives it in memory.
export class TestOAuthClient implements OAuthClientProvider {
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

export function mcpTransport(answer: Answer, provider: OAuthClientProvider, origin = RULARK) {
  return new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), { authProvider: provider, fetch: async (input, init) => answer(new Request(input, init)) });
}

// Starts the MCP client's authorization as an MCP client does: the 401 names the protected resource metadata, which
// leads to the authorization server; the client registers itself and sends the person's browser to authorize.
export async function startAuthorization(browser: Browser, provider: TestOAuthClient): Promise<{ page: Response; transport: StreamableHTTPClientTransport }> {
  const transport = mcpTransport(browser.answer, provider, browser.origin);
  await expect(new Client({ name: "test", version: "0.0.0" }).connect(transport)).rejects.toThrow(UnauthorizedError);
  return { page: await browser.open(provider.authorizationUrl!.pathname + provider.authorizationUrl!.search), transport };
}

// Allows the client on the consent page, hands the code back to the client, and connects with its token.
export async function allow(browser: Browser, consent: Response, provider: TestOAuthClient, transport: StreamableHTTPClientTransport): Promise<Client> {
  // Every space of the person.
  const spaces = [...(await consent.clone().text()).matchAll(/name="space" value="(\d+)"/g)].map((m): [string, string] => ["space", m[1]!]);
  const back = await browser.submit(consent, { name: "accept", value: "true" }, spaces);
  await transport.finishAuth(new URL(back.headers.get("location")!).searchParams);
  const client = declare(new Client({ name: "test", version: "0.0.0" }));
  await client.connect(mcpTransport(browser.answer, provider, browser.origin));
  return client;
}
