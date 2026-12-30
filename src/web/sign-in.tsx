import { Hono, type HonoRequest, type MiddlewareHandler } from "hono";
import { setCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { APIError } from "better-auth/api";
import { allowedLogin, type Auth, LOGIN_NOT_ALLOWED, type SignInConfig } from "../auth";
import { clientName, disconnectAgent, listAgents, personalData } from "../core/account";
import type { Encryption } from "../core/texts";
import type { Db } from "../db/client";
import type { Log } from "../log";
import { AccountPage } from "./account-page";
import { download } from "./download";
import { MessagePage } from "./layout";
import { filterInQuery, readFilter, withQuery } from "./rule-index";
import { errorPage, INVITE_COOKIE, type WebEnv } from "./routes";
import { ConsentPage, NotAllowedPage, SignInPage } from "./sign-in-pages";

// Pages anyone may open: they start GitHub sign-in (ADR 0003).
export function createSignInApp(auth: Auth, log: Log): Hono {
  const app = new Hono();
  app.use(csrf());
  app.onError(errorPage(log));

  // An invite link. Opening it changes nothing: mail servers open links too.
  app.get("/join", async (c, next) => {
    const token = c.req.query("token");
    if (token === undefined) return next();
    setCookie(c, INVITE_COOKIE, token, { path: "/join", httpOnly: true, secure: new URL(c.req.url).protocol === "https:", sameSite: "Lax", maxAge: 60 * 60 });
    return c.redirect("/join", 303);
  });

  app.get("/sign-in", (c) => {
    const error = c.req.query("error");
    const next = returnPath(c.req.query("next"));
    if (error === LOGIN_NOT_ALLOWED) return c.html(<NotAllowedPage next={next} />, 403);
    const notice = error !== undefined ? "failed" : c.req.query("unsaved") ? "unsaved" : undefined;
    return c.html(<SignInPage oauthQuery={signedQuery(c.req.url)} next={next} notice={notice} />);
  });

  app.post("/sign-in/github", async (c) => {
    const form = await c.req.parseBody();
    const oauthQuery = typeof form.oauth_query === "string" ? form.oauth_query : undefined;
    const next = returnPath(form.next);
    return redirectFromJson(() =>
      auth.api.signInSocial({
        body: {
          provider: "github",
          callbackURL: next,
          errorCallbackURL: signInPath({ next }),
          // GitHub otherwise signs in again as the account that was just refused.
          ...(form.account === "choose" && { additionalParams: { prompt: "select_account" } }),
          // Read by the mcp plugin's hook, which the endpoint's body type does not list.
          ...({ oauth_query: oauthQuery } as object),
        },
        headers: c.req.raw.headers,
        asResponse: true,
      }),
    );
  });

  return app;
}

// The pages about the person's own sign-in: the consent an MCP client's authorization request lands on, and signing out.
export function createSignedInApp(auth: Auth, db: Db, log: Log, encryption?: Encryption): Hono<WebEnv> {
  const app = new Hono<WebEnv>();
  app.use(csrf());
  app.onError(errorPage(log));

  app.get("/consent", async (c) => {
    const oauthQuery = signedQuery(c.req.url);
    const clientId = c.req.query("client_id");
    const redirectUri = c.req.query("redirect_uri");
    if (!oauthQuery || !clientId || !redirectUri) return c.redirect("/", 303);
    if (!URL.canParse(redirectUri)) return notContinued(400);
    let client;
    try {
      client = await auth.api.getOAuthClientPublic({ query: { client_id: clientId }, headers: c.req.raw.headers });
    } catch (error) {
      if (!(error instanceof APIError)) throw error;
      return notContinued(error.statusCode);
    }
    return c.html(<ConsentPage clientName={client.client_name ?? clientId} redirectHost={new URL(redirectUri).host} login={c.get("person").login} oauthQuery={oauthQuery} />);
  });

  app.post("/consent", async (c) => {
    const form = await c.req.parseBody();
    return redirectFromJson(() =>
      auth.api.oauth2Consent({
        body: { accept: form.accept === "true", oauth_query: typeof form.oauth_query === "string" ? form.oauth_query : undefined },
        headers: c.req.raw.headers,
        asResponse: true,
      }),
    );
  });

  // Signed-in people only, so userId is never null here.
  app.get("/account", async (c) => {
    const agents = await listAgents(db, c.get("person").userId!);
    // The address names the agent, so only one that is no longer connected is said to be disconnected.
    const named = c.req.query("disconnected");
    const disconnected = named !== undefined && !agents.some((a) => a.clientId === named) ? await clientName(db, named) : undefined;
    return c.html(<AccountPage login={c.get("person").login} agents={agents} disconnected={disconnected} />);
  });

  app.get("/account/data.json", async (c) => {
    const person = c.get("person");
    return download(`rulark-${person.login}.json`, await personalData(db, { ...person, userId: person.userId! }, encryption));
  });

  app.post("/account/agents/:client/disconnect", async (c) => {
    const userId = c.get("person").userId!;
    const agent = (await listAgents(db, userId)).find((a) => a.clientId === c.req.param("client"));
    if (agent) await disconnectAgent(db, userId, agent.clientId);
    return c.redirect(`/account${agent ? `?${new URLSearchParams({ disconnected: agent.clientId })}` : ""}`, 303);
  });

  app.post("/sign-out", async (c) => {
    const response = await auth.api.signOut({ headers: c.req.raw.headers, asResponse: true });
    return redirect("/sign-in", response);
  });

  return app;
}

// Every page behind it needs a session of an allowlisted GitHub login, whose login then signs what the person does.
export function requireSignIn(auth: Auth, config: SignInConfig): MiddlewareHandler<WebEnv> {
  return async (c, next) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.redirect(await pathToSignIn(c.req), 303);
    const login = allowedLogin(config, session.user);
    if (!login) return c.html(<NotAllowedPage next="/" />, 403);
    c.set("person", { login, userId: session.user.id });
    await next();
  };
}

// Signing in brings the person back to the page they asked for, or to the Rule, the list or the Settings page whose form they sent.
async function pathToSignIn(req: HonoRequest): Promise<string> {
  if (req.method === "GET") return signInPath({ next: returnPath(req.path + new URL(req.url).search) });
  const sentFrom = pageOfForm(req.path);
  if (!sentFrom) return "/sign-in";
  const form = await req.parseBody();
  const space = sentFrom.startsWith("/settings") && typeof form.space === "string" ? `?${new URLSearchParams({ space: form.space })}` : "";
  return signInPath({ next: returnPath(space ? sentFrom + space : withQuery(sentFrom, readFilter(form))), unsaved: true });
}

// The page that has the form sent to this path.
function pageOfForm(path: string): string | undefined {
  if (path === "/archive") return "/";
  if (path.startsWith("/account/")) return "/account";
  const product = /^(?:\/members\/[^/]+)?\/products\/([A-Za-z]{2,10})(?:\/|$)/.exec(path)?.[1];
  if (product) return `/settings/products/${product}`;
  if (path === "/products") return "/settings/new-product";
  if (/^\/(invites|members)\b/.test(path)) return "/settings/members";
  return /^\/join\b|^\/rules\/[^/]+(?=\/)/.exec(path)?.[0];
}

function signInPath({ next, unsaved }: { next: string; unsaved?: boolean }): string {
  const query = new URLSearchParams({ ...(next !== "/" && { next }), ...(unsaved && { unsaved: "true" }) }).toString();
  return query ? `/sign-in?${query}` : "/sign-in";
}

// Anyone can write this address in a link, so it is rebuilt from what Rulark knows, the list or a Rule page with its
// filter, a page of Settings or an invite: sign-in must not send the person to another site.
function returnPath(next: unknown): string {
  const [, path, query] = (typeof next === "string" && /^(\/|\/account|\/products|\/members|\/settings(?:\/members|\/space|\/new-product|\/products\/[A-Z]{2,10})?|\/join|\/rules\/[A-Z]{2,10}-\d+)(?:\?(.*))?$/i.exec(next)) || [];
  if (!path) return "/";
  const params = new URLSearchParams(query);
  // A page of Settings keeps the space it was of.
  const space = path.startsWith("/settings") && /^\d{1,9}$/.exec(params.get("space") ?? "")?.[0];
  return space ? `${path}?space=${space}` : withQuery(path, filterInQuery(params));
}

// The signed authorization request Better Auth adds to the sign-in and consent URLs, read as its client plugin
// (@better-auth/oauth-provider/client) reads it: sig, the ba_param list, and the parameters that list names.
function signedQuery(url: string): string | undefined {
  const params = new URL(url).searchParams;
  const signed = new Set(params.getAll("ba_param"));
  if (!params.has("sig") || signed.size === 0) return undefined;
  return new URLSearchParams([...params].filter(([name]) => name === "sig" || name === "ba_param" || signed.has(name))).toString();
}

// Better Auth answers these endpoints with JSON naming the next URL; a form post needs a redirect, with the cookies it set.
// It refuses an authorization request that expired (after 10 minutes) or was altered.
async function redirectFromJson(call: () => Promise<Response>): Promise<Response> {
  let response: Response;
  try {
    response = await call();
  } catch (error) {
    if (!(error instanceof APIError)) throw error;
    return notContinued(error.statusCode);
  }
  if (!response.ok) return notContinued(response.status);
  const { url } = (await response.json()) as { url: string };
  return redirect(url, response);
}

// Keeps the cookies Better Auth set or cleared.
function redirect(location: string, response: Response): Response {
  const headers = new Headers({ location });
  for (const cookie of response.headers.getSetCookie()) headers.append("set-cookie", cookie);
  return new Response(null, { status: 303, headers });
}

function notContinued(status: number): Response {
  const page = <MessagePage title="Sign-in did not complete" message="Rulark could not continue this request; it may have expired. Start again from the app that sent you here." />;
  return new Response(String(page), { status, headers: { "content-type": "text/html; charset=UTF-8" } });
}
