import { Hono, type MiddlewareHandler } from "hono";
import { csrf } from "hono/csrf";
import { APIError } from "better-auth/api";
import { allowedLogin, type Auth, LOGIN_NOT_ALLOWED, type SignInConfig } from "../auth";
import type { Log } from "../log";
import { ConsentPage, MessagePage, NotAllowedPage, SignInPage } from "./pages";
import { errorPage, type WebEnv } from "./routes";

// Pages anyone may open: they start GitHub sign-in (ADR 0003).
export function createSignInApp(auth: Auth, log: Log): Hono {
  const app = new Hono();
  app.use(csrf());
  app.onError(errorPage(log));

  app.get("/sign-in", (c) => {
    const error = c.req.query("error");
    if (error === LOGIN_NOT_ALLOWED) return c.html(<NotAllowedPage />, 403);
    return c.html(<SignInPage oauthQuery={signedQuery(c.req.url)} failed={error !== undefined} />);
  });

  app.post("/sign-in/github", async (c) => {
    const form = await c.req.parseBody();
    const oauthQuery = typeof form.oauth_query === "string" ? form.oauth_query : undefined;
    return redirectFromJson(() =>
      auth.api.signInSocial({
        // oauth_query is read by the mcp plugin's hook, which the endpoint's body type does not list.
        body: { provider: "github", callbackURL: "/", errorCallbackURL: "/sign-in", ...({ oauth_query: oauthQuery } as object) },
        headers: c.req.raw.headers,
        asResponse: true,
      }),
    );
  });

  return app;
}

// The consent page an MCP client's authorization request lands on, once the person is signed in.
export function createConsentApp(auth: Auth, log: Log): Hono<WebEnv> {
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
    return c.html(<ConsentPage clientName={client.client_name ?? clientId} redirectHost={new URL(redirectUri).host} login={c.get("login")} oauthQuery={oauthQuery} />);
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

  return app;
}

// Every page behind it needs a session of an allowlisted GitHub login, whose login then signs what the person does.
export function requireSignIn(auth: Auth, config: SignInConfig): MiddlewareHandler<WebEnv> {
  return async (c, next) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.redirect("/sign-in", 303);
    const login = allowedLogin(config, session.user);
    if (!login) return c.html(<NotAllowedPage />, 403);
    c.set("login", login);
    await next();
  };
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
  const headers = new Headers({ location: url });
  for (const cookie of response.headers.getSetCookie()) headers.append("set-cookie", cookie);
  return new Response(null, { status: 303, headers });
}

function notContinued(status: number): Response {
  const page = <MessagePage title="Sign-in did not complete" message="Rulark could not continue this request; it may have expired. Start again from the app that sent you here." />;
  return new Response(String(page), { status, headers: { "content-type": "text/html; charset=UTF-8" } });
}
