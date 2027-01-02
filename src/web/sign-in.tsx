import { type Context, Hono, type HonoRequest, type MiddlewareHandler } from "hono";
import { setCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { APIError } from "better-auth/api";
import { type LimitPerson, type Refusal, refusalOf } from "../admission";
import { allowedLogin, type Auth, LOGIN_NOT_ALLOWED, type SignInConfig } from "../auth";
import { type InstanceData, personalData } from "../core/account";
import { clientName, forgetAgent, grantSpaces, listAgents } from "../core/agents";
import { type Accounts, askAccountDeletion, checkDeletionLink, deletionPlan } from "../core/account-deletion";
import { PERSON_BLOCKED } from "../core/blocks";
import { InvalidMember } from "../core/members";
import type { Person, Reach } from "../core/reach";
import type { Db } from "../db/client";
import type { Log } from "../log";
import { AccountPage } from "./account-page";
import { ConfirmDeletionPage, DeleteAccountPage, DeletionLinkSentPage, deletionEmail } from "./account-deletion";
import { download } from "./download";
import type { SendEmail } from "./invite-email";
import { MessagePage, RefusalPage } from "./layout";
import { filterInQuery, readFilter, withQuery } from "./rule-index";
import { DELETION_COOKIE, errorPage, INVITE_COOKIE, type WebEnv } from "./routes";
import { AgentsPage, ConsentPage, NotAllowedPage, SignInPage } from "./sign-in-pages";

// Pages anyone may open: they start the sign-in, with GitHub (ADR 0003) or, on one's own machine, with the link of the terminal.
export function createSignInApp(auth: Auth, log: Log, { refusedPath, github }: Pick<SignInConfig, "refusedPath" | "github">): Hono {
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

  // The link that confirms the deletion of a space, which only the signed-in person who asked can use.
  app.get("/delete-space", async (c, next) => {
    const token = c.req.query("token");
    if (token === undefined) return next();
    setCookie(c, DELETION_COOKIE, token, { path: "/delete-space", httpOnly: true, secure: new URL(c.req.url).protocol === "https:", sameSite: "Lax", maxAge: 60 * 60 });
    return c.redirect("/delete-space", 303);
  });

  app.get("/sign-in", (c) => {
    const error = c.req.query("error");
    const next = returnPath(c.req.query("next"));
    if (error === LOGIN_NOT_ALLOWED) return c.html(<NotAllowedPage next={next} waitlist={refusedPath} />, 403);
    const notice = error !== undefined ? "failed" : c.req.query("unsaved") ? "unsaved" : c.req.query("deleted") ? "deleted" : undefined;
    return c.html(<SignInPage oauthQuery={signedQuery(c.req.url)} next={next} notice={notice} link={!github} />);
  });

  if (!github) {
    app.get("/sign-in/link", async (c) => {
      const { headers, response } = await auth.api.signInWithLink({ body: { token: c.req.query("token") ?? "" }, returnHeaders: true });
      if (!response.signedIn) return c.html(<SignInPage oauthQuery={undefined} next="/" notice="used" link />, 403);
      return new Response(null, { status: 303, headers: [...headers, ["location", "/"]] });
    });
    return app;
  }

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
export function createSignedInApp(auth: Auth, db: Db, log: Log, reachOf: (person: Person) => Reach, accounts: Accounts, sendEmail?: SendEmail, instance?: InstanceData): Hono<WebEnv> {
  const app = new Hono<WebEnv>();
  app.use(csrf());
  app.onError(errorPage(log));

  const spacesOf = (person: Person) => reachOf(person).spaces.list();

  // The consent page of an authorization request, which names the client and where the access goes.
  async function consentPage(c: Context<WebEnv>, { oauthQuery, clientId, redirectUri, unticked }: { oauthQuery: string; clientId: string | null; redirectUri: string | null; unticked?: boolean }) {
    if (!clientId || !redirectUri || !URL.canParse(redirectUri)) return notContinued(400);
    let client;
    try {
      client = await auth.api.getOAuthClientPublic({ query: { client_id: clientId }, headers: c.req.raw.headers });
    } catch (error) {
      if (!(error instanceof APIError)) throw error;
      return notContinued(error.statusCode);
    }
    const person = c.get("person");
    const page = <ConsentPage clientName={client.client_name ?? clientId} redirectHost={new URL(redirectUri).host} login={person.login} oauthQuery={oauthQuery} spaces={await spacesOf(person)} unticked={unticked} />;
    return c.html(page, unticked ? 422 : 200);
  }

  app.get("/consent", (c) => {
    const oauthQuery = signedQuery(c.req.url);
    const clientId = c.req.query("client_id");
    const redirectUri = c.req.query("redirect_uri");
    if (!oauthQuery || !clientId || !redirectUri) return c.redirect("/", 303);
    return consentPage(c, { oauthQuery, clientId, redirectUri });
  });

  app.post("/consent", async (c) => {
    const form = await c.req.parseBody({ all: true });
    const oauthQuery = typeof form.oauth_query === "string" ? form.oauth_query : undefined;
    const person = c.get("person");
    const accept = form.accept === "true";
    const ticked = new Set([form.space].flat().map(Number));
    // Only spaces of the person, whatever the form sends.
    const chosen = accept ? (await spacesOf(person)).filter((space) => ticked.has(space.id)).map((space) => space.id) : [];
    const request = new URLSearchParams(oauthQuery);
    if (accept && oauthQuery && chosen.length === 0) return consentPage(c, { oauthQuery, clientId: request.get("client_id"), redirectUri: request.get("redirect_uri"), unticked: true });
    const response = await redirectFromJson(() => auth.api.oauth2Consent({ body: { accept, oauth_query: oauthQuery }, headers: c.req.raw.headers, asResponse: true }));
    // Better Auth refuses a request that was altered, so the client id is the signed one once it accepts.
    const agent = request.get("client_id");
    if (accept && response.status === 303 && person.userId && agent) await grantSpaces(db, person.userId, agent, chosen);
    return response;
  });

  // Signed-in people only, so userId is never null here.
  app.get("/agents", async (c) => {
    const agents = await listAgents(db, c.get("person").userId!);
    // The address names the agent, so only one that is no longer authorized is said to be canceled.
    const named = c.req.query("canceled");
    const canceled = named !== undefined && !agents.some((a) => a.clientId === named) ? await clientName(db, named) : undefined;
    return c.html(<AgentsPage agents={agents} canceled={canceled} />);
  });

  app.post("/agents/cancel", async (c) => {
    const { agent } = await c.req.parseBody();
    const userId = c.get("person").userId!;
    const found = (await listAgents(db, userId)).find((a) => a.clientId === agent);
    if (found) await forgetAgent(db, userId, found.clientId);
    return c.redirect(`/agents${found ? `?${new URLSearchParams({ canceled: found.clientId })}` : ""}`, 303);
  });

  // Signed-in people only, so userId is never null here.
  app.get("/account", (c) => c.html(<AccountPage login={c.get("person").login} blocked={c.get("blocked")} />));

  app.get("/account/data.json", async (c) => {
    const person = c.get("person");
    return download(`rulark-${person.login}.json`, await personalData(db, reachOf(person), { ...person, userId: person.userId! }, instance));
  });

  const deletionPage = async (c: Context<WebEnv>, status: 200 | 422 | 502 = 200, refused?: string) =>
    new Response(String(<DeleteAccountPage plan={await deletionPlan(db, accounts.standingIn, c.get("person").userId!)} canEmail={sendEmail !== undefined} refused={refused} />), {
      status,
      headers: { "content-type": "text/html; charset=UTF-8" },
    });

  // Opening the link changes nothing: mail servers open links too.
  app.get("/account/delete", async (c) => {
    const userId = c.get("person").userId!;
    const token = c.req.query("token");
    if (token === undefined) return deletionPage(c);
    try {
      await checkDeletionLink(db, token, userId);
    } catch (error) {
      if (!(error instanceof InvalidMember)) throw error;
      return deletionPage(c, 422, error.message);
    }
    return c.html(<ConfirmDeletionPage plan={await deletionPlan(db, accounts.standingIn, userId)} token={token} />);
  });

  app.post("/account/delete", async (c) => {
    const { login, userId } = c.get("person");
    if (!sendEmail) return deletionPage(c, 422);
    try {
      const { token, email } = await askAccountDeletion(db, accounts.standingIn, userId!, instance);
      const link = `${new URL(c.req.url).origin}/account/delete?${new URLSearchParams({ token })}`;
      try {
        await sendEmail(deletionEmail({ to: email, login, link }));
      } catch (error) {
        // Without the message, which can quote the address (OBSERVABILITY.md §4).
        log("account.deletion_email_failed", { error: { code: error instanceof Error && "code" in error ? error.code : undefined, name: error instanceof Error ? error.name : typeof error } });
        return deletionPage(c, 502, "Rulark could not send the email, so nothing was changed. Try again later.");
      }
      return c.html(<DeletionLinkSentPage email={email} />);
    } catch (error) {
      if (!(error instanceof InvalidMember)) throw error;
      return deletionPage(c, 422, error.message);
    }
  });

  app.post("/account/delete/confirm", async (c) => {
    const userId = c.get("person").userId!;
    const { token } = await c.req.parseBody();
    try {
      await accounts.erase(typeof token === "string" ? token : "", userId, instance);
      log("account.deleted", {});
    } catch (error) {
      if (!(error instanceof InvalidMember)) throw error;
      return deletionPage(c, 422, error.message);
    }
    // The session went with the account; this clears its cookie.
    const response = await auth.api.signOut({ headers: c.req.raw.headers, asResponse: true });
    return redirect("/sign-in?deleted=true", response);
  });

  app.post("/sign-out", async (c) => {
    const response = await auth.api.signOut({ headers: c.req.raw.headers, asResponse: true });
    return redirect("/sign-in", response);
  });

  return app;
}

export const tooManyOfPersonPage = (c: Context, { message, headers }: Refusal) => c.html(<RefusalPage title="Too many requests" message={message} sent={c.req.method === "POST"} />, 429, headers);

export const blockedAccount = (c: Context) =>
  c.html(
    <RefusalPage title="Account blocked" message={PERSON_BLOCKED} sent={c.req.method === "POST"}>
      <p>
        <a href="/account/data.json">Download my data</a>
      </p>
      <p>
        <a href="/account/delete">Delete my account</a>
      </p>
    </RefusalPage>,
    403,
  );

// What takes a person's data and account out of Rulark, and signing out, which matters on a shared browser.
const OPEN_TO_BLOCKED = ["/sign-out", "/account", "/account/data.json", "/account/delete", "/account/delete/confirm"];

// Every page behind it needs a session of a GitHub login this instance lets in, whose login then signs what the person does.
export function requireSignIn(auth: Auth, isBlocked: (userId: string) => Promise<boolean>, config: SignInConfig, limitPerson?: LimitPerson): MiddlewareHandler<WebEnv> {
  return async (c, next) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) return c.redirect(await pathToSignIn(c.req), 303);
    const login = await allowedLogin(config, session.user);
    if (!login) return c.html(<NotAllowedPage next="/" waitlist={config.refusedPath} />, 403);
    // Signing out stays open to a refused person, who may be on a shared browser.
    const refusal = c.req.path === "/sign-out" ? undefined : await refusalOf(limitPerson, session.user.id, "web");
    if (refusal) return tooManyOfPersonPage(c, refusal);
    const blocked = await isBlocked(session.user.id);
    if (blocked && !OPEN_TO_BLOCKED.includes(c.req.path)) return blockedAccount(c);
    c.set("blocked", blocked);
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
  // The button that deletes keeps its link, whose token returnPath checks.
  if (sentFrom === "/account/delete" && typeof form.token === "string") return signInPath({ next: returnPath(`${sentFrom}?${new URLSearchParams({ token: form.token })}`), unsaved: true });
  const space = sentFrom.startsWith("/settings") && typeof form.space === "string" ? `?${new URLSearchParams({ space: form.space })}` : "";
  const next = sentFrom.includes("?") || space ? sentFrom + space : withQuery(sentFrom, readFilter(form));
  return signInPath({ next: returnPath(next), unsaved: true });
}

// The page that has the form sent to this path.
function pageOfForm(path: string): string | undefined {
  if (path === "/archive") return "/";
  if (path.startsWith("/account/delete")) return "/account/delete";
  if (path === "/agents/cancel") return "/agents";
  if (path.startsWith("/preferences")) return "/preferences";
  const product = /^(?:\/members\/[^/]+)?\/products\/([A-Za-z]{2,10})(?:\/|$)/.exec(path)?.[1];
  if (product) return `/settings/products/${product}`;
  if (path === "/products") return "/settings/new-product";
  if (path === "/spaces") return "/spaces/new";
  if (path === "/delete-space") return path;
  // The forms that rename or delete a space name it in their address.
  const named = /^\/spaces\/(\d{1,9})\/(?:name|delete|delete-now|keep)$/.exec(path)?.[1];
  if (named) return `/settings/space?space=${named}`;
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
  const [, path, query] = (typeof next === "string" && /^(\/|\/account(?:\/delete)?|\/agents|\/preferences|\/products|\/members|\/settings(?:\/members|\/space|\/new-product|\/products\/[A-Z]{2,10})?|\/spaces\/new|\/join|\/delete-space|\/operator|\/rules\/[A-Z]{2,10}-\d+)(?:\?(.*))?$/i.exec(next)) || [];
  if (!path) return "/";
  const params = new URLSearchParams(query);
  // The link that confirms the deletion of an account keeps its token.
  const token = path === "/account/delete" && /^[0-9a-f]{64}$/.exec(params.get("token") ?? "")?.[0];
  if (token) return `${path}?token=${token}`;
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
