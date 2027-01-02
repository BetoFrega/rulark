import { Hono } from "hono";
import { requireMcpAuth } from "@better-auth/mcp";
import { createMcpHandler, isLegacyRequest } from "@modelcontextprotocol/server";
import type { JWTVerifyGetKey } from "jose";
import { type LimitPerson, refusalOf } from "./admission";
import { allowedLogin, AUTH_BASE_PATH, authDatabase, createAuth, type GitHubSignIn, mcpResource, type SignInConfig } from "./auth";
import * as authSchema from "./db/auth-schema";
import { type PreferenceStore, preferenceStore } from "./core/preferences";
import { type Accounts, accountsIn } from "./core/account-deletion";
import { agentAllowed, forgetAgent, reachedSpaces } from "./core/agents";
import { isPersonBlocked, PERSON_BLOCKED } from "./core/blocks";
import type { Person, Reach, SaveEvidence } from "./core/reach";
import type { Origin } from "./core/rules";
import { reachesOf, saveEvidenceIn } from "./core/spaces";
import type { Encryption } from "./core/texts";
import type { Db } from "./db/client";
import type { Log } from "./log";
import { createMcpServer } from "./mcp/server";
import { createDocsApp } from "./web/docs";
import { createStatusEvidenceApp, STATUS_EVIDENCE_PATH } from "./status-evidence";
import { fontResponse } from "./web/font-response";
import type { SendEmail } from "./web/invite-email";
import { withAccount } from "./web/layout";
import { createWebApp, errorPage, LOCAL_PERSON, notFoundPage, TOO_MANY_REQUESTS, tooManyRequestsPage, type WebEnv } from "./web/routes";
import { blockedAccount, createSignedInApp, createSignInApp, requireSignIn, tooManyOfPersonPage } from "./web/sign-in";
import type { Extension } from "./extension";

// The Better Auth endpoints served over HTTP: GitHub's return after sign-in, and what an MCP client needs to find
// the authorization server, register and get a token. Rulark's own pages call the others in-process.
const AUTH_ROUTES = [
  ["GET", "/.well-known/oauth-protected-resource/mcp"],
  ["GET", `/.well-known/oauth-authorization-server${AUTH_BASE_PATH}`],
  ["GET", `${AUTH_BASE_PATH}/callback/github`],
  ["GET", `${AUTH_BASE_PATH}/oauth2/authorize`],
  ["POST", `${AUTH_BASE_PATH}/oauth2/register`],
  ["POST", `${AUTH_BASE_PATH}/oauth2/token`],
] as const;

// The routes anyone can call on the Workers entry; several of them write to the database.
const OPEN_ROUTE_PATTERNS = ["/.well-known/*", `${AUTH_BASE_PATH}/*`, "/sign-in/github", "/join", "/delete-space", STATUS_EVIDENCE_PATH];

// Answers whether this request may go on, for example within a per-IP rate limit; the entry provides it.
export type RequestLimit = (request: Request) => Promise<boolean>;

// Two answers of InstanceData, which every request needs.
export interface InstanceRead {
  admitted: boolean;
  address: string | undefined;
}

// Where the spaces are, Better Auth's tables, and what every page reads of its person. Other shared data is in createApp's db.
export interface Store {
  auth: ReturnType<typeof authDatabase>;
  // preferred: the space the person chose last. only: for an agent, the only spaces it reaches, among those of the person.
  reachesOf(person: Person, among?: { preferred?: number; only?: readonly number[] }): (via: Origin) => Reach;
  saveEvidence: SaveEvidence;
  accounts: Accounts;
  isBlocked(userId: string): Promise<boolean>;
  agentAllowed(userId: string, clientId: string, issuedAt: number): Promise<boolean>;
  reachedSpaces(userId: string, clientId: string): Promise<number[]>;
  // What was read for this request of what the instance keeps about this GitHub account. Undefined when nothing was.
  instanceRead?(githubId: string): Promise<InstanceRead | undefined>;
  preferences: PreferenceStore;
  // Whether its daily run emails who has Rules to approve (RULARK-332).
  notifiesApprovers?: boolean;
}

const postgresStore = (db: Db, encryption?: Encryption, extension?: Extension): Store => ({
  auth: authDatabase(db, "pg", authSchema),
  reachesOf: (person, { preferred, only } = {}) => reachesOf(db, person, encryption, preferred, only, extension?.memberLimit, extension?.account),
  saveEvidence: saveEvidenceIn(db),
  accounts: accountsIn(db),
  isBlocked: (userId) => isPersonBlocked(db, userId),
  agentAllowed: (...agent) => agentAllowed(db, ...agent),
  reachedSpaces: (...agent) => reachedSpaces(db, ...agent),
  preferences: preferenceStore(db),
});

// Without signIn (the Node entries, on localhost) nobody signs in. With it (the Workers entry), every route
// below needs a signed-in GitHub login that the instance lets in (the allowlist, or its extension), except the sign-in pages, the extension's open pages, Better Auth's endpoints
// (ADR 0003) and the route for the evidence of connected repositories, which checks their token (ADR 0004).
// store: without it, the spaces are in db, which is then PostgreSQL.
// encryption: how the text of each space is encrypted in PostgreSQL; without it, every text is stored readable (ADR 0006).
// sendEmail: sends the invites; without it, an administrator can only copy the link.
// limitPerson: counts the requests of each person who signed in; without it, there is no limit.
// extension: what one instance adds (ADR 0008), for a Rulark that requires sign-in.
// webOrigin starts the links that MCP tools return; without it, they use the origin the agent called.
export function createApp(options: { db: Db; store?: Store; log: Log; signIn?: SignInConfig; webOrigin?: string; githubActionsKeys?: JWTVerifyGetKey; limitOpenRoutes?: RequestLimit; limitPerson?: LimitPerson; encryption?: Encryption; sendEmail?: SendEmail; extension?: Extension }): Hono<WebEnv> {
  const { db, log, webOrigin, githubActionsKeys, limitOpenRoutes, limitPerson, encryption, sendEmail, extension } = options;
  const store = options.store ?? postgresStore(db, encryption, extension);
  const signIn = options.signIn && extension ? { ...options.signIn, admits: async (id: string) => (await store.instanceRead?.(id))?.admitted ?? extension.account.admits(db, id), refusedPath: extension.refusedPath } : options.signIn;
  // only: the spaces that the person ticked for this agent; without it, the agent is on localhost and reaches what there is.
  const serveMcp = async (request: Request, person: Person, only?: number[]) => {
    const handler = createMcpHandler(() => createMcpServer({ reachAs: store.reachesOf(person, { only }), log, webOrigin: webOrigin ?? new URL(request.url).origin }));
    const isLegacy = await isLegacyRequest(request);
    const response = await handler.fetch(request);
    // To a client of a protocol before 2026-07-28, the SDK answers with a stream before the tool runs, and the Workers entry
    // closes the database connection once it has the response. Reading the whole stream first lets the tool finish.
    return isLegacy && response.body ? new Response(await response.text(), response) : response;
  };
  const app = new Hono<WebEnv>();
  if (signIn) {
    const auth = createAuth(store.auth, signIn, log);
    // Better Auth starts reading the database as soon as it is created. Every request waits for that, so it never
    // outlives the request's database connection.
    app.use(async (_c, next) => {
      await auth.$context;
      await next();
    });
    // Before sign-in, because anyone reads the documentation, and after the wait above: the Workers entry closes the
    // database connection once it has the response.
    app.route("/", createDocsApp());
    // Before Better Auth's routes, so a refused request writes nothing.
    if (limitOpenRoutes) {
      for (const pattern of [...OPEN_ROUTE_PATTERNS, ...(extension?.limitedPaths ?? [])]) {
        app.use(pattern, async (c, next) => {
          if (await limitOpenRoutes(c.req.raw)) return next();
          return ["/sign-in/github", "/join", "/delete-space", ...(extension?.limitedPaths ?? [])].includes(c.req.path) ? tooManyRequestsPage(c) : c.text(TOO_MANY_REQUESTS, 429, { "retry-after": "60" });
        });
      }
    }
    for (const [method, path] of AUTH_ROUTES) app.on(method, path, (c) => auth.handler(c.req.raw));
    const protectedMcp = requireMcpAuth(
      auth,
      async (request, claims) => {
        const user = claims.sub ? await (await auth.$context).internalAdapter.findUserById(claims.sub) : null;
        const login = await allowedLogin(signIn, user);
        if (!user || !login) return new Response("This GitHub account is not on Rulark's allowlist.", { status: 403 });
        const refusal = await refusalOf(limitPerson, user.id);
        if (refusal) return new Response(refusal.message, { status: 429, headers: refusal.headers });
        // Lists of messages are refused because batching is out of the MCP standard: 2025-03-26 added it, 2025-06-18
        // removed it (https://modelcontextprotocol.io/specification/2025-06-18/changelog). The limit of the person would
        // also count a list as one call.
        if (limitPerson && request.method === "POST" && Array.isArray(await request.clone().json().catch(() => undefined))) {
          return new Response("Send one JSON-RPC message in each request: Rulark does not accept batches.", { status: 400 });
        }
        if (await store.isBlocked(user.id)) return new Response(PERSON_BLOCKED, { status: 403 });
        const agent = String(claims.azp ?? claims.client_id ?? "");
        const refused = (message: string) => new Response(message, { status: 401, headers: { "www-authenticate": `Bearer error="invalid_token", resource_metadata="${signIn.baseUrl}/.well-known/oauth-protected-resource/mcp"` } });
        if (!(await store.agentAllowed(user.id, agent, claims.iat ?? 0))) return refused("This agent's access was canceled. Authorize it again.");
        const only = await store.reachedSpaces(user.id, agent);
        if (only.length === 0) {
          // Without this, authorizing again would skip the page where the spaces are ticked.
          await forgetAgent(db, user.id, agent);
          return refused("This agent reaches no space. Authorize it again and tick the spaces it may use.");
        }
        return serveMcp(request, { login, userId: user.id }, only);
      },
      { resource: mcpResource(signIn) },
    );
    app.all("/mcp", (c) => protectedMcp(c.req.raw));
    app.route("/", createSignInApp(auth, log, signIn));
    if (githubActionsKeys) app.route("/", createStatusEvidenceApp({ save: store.saveEvidence, audience: signIn.baseUrl, keys: githubActionsKeys }));
    if (extension && !signIn.github) throw new Error("An extension needs sign-in with GitHub");
    const address = async (githubId: string) => {
      const read = await store.instanceRead?.(githubId);
      return read ? read.address : extension?.account.address(db, githubId);
    };
    const context = { db, log, signIn: signIn as GitHubSignIn, sendEmail, address, session: async (headers: Headers) => (await auth.api.getSession({ headers }))?.user };
    if (extension) {
      // The extension's open pages act for whoever is signed in, such as sending them email.
      for (const path of extension.limitedPaths) {
        app.use(path, async (c, next) => {
          const user = await context.session(c.req.raw.headers);
          const refusal = user && (await refusalOf(limitPerson, user.id));
          if (refusal) return tooManyOfPersonPage(c, refusal);
          if (user && (await store.isBlocked(user.id))) return blockedAccount(c);
          await next();
        });
      }
      app.route("/", extension.openRoutes(context));
    }
    app.use(requireSignIn(auth, store.isBlocked, signIn, limitPerson));
    app.use(withAccount(store.preferences));
    if (extension) {
      const gate = extension.signedInGate(context);
      // A blocked person reaches only their data and account, which nothing of the extension's holds back.
      app.use((c, next) => (c.get("blocked") ? next() : gate(c, next)));
    }
    if (extension) app.route("/", extension.signedInRoutes(context));
    app.route("/", createSignedInApp(auth, db, log, (person) => store.reachesOf(person)("web"), store.accounts, sendEmail, extension?.account));
  } else {
    app.route("/", createDocsApp());
    app.get("/fonts/*", (c) => fontResponse(c.req.path) ?? notFoundPage(c));
    app.all("/mcp", (c) => serveMcp(c.req.raw, LOCAL_PERSON));
    app.use(async (c, next) => {
      c.set("person", LOCAL_PERSON);
      await next();
    });
  }
  app.route("/", createWebApp({ reachOf: (person, preferred) => store.reachesOf(person, { preferred })("web"), log, canSignOut: signIn !== undefined, withGitHub: signIn?.github !== undefined, preferences: signIn && store.preferences, sendEmail, dailyEmail: Boolean(signIn && sendEmail && store.notifiesApprovers) }));
  app.notFound(notFoundPage);
  // For faults in the middleware above, such as the sign-in check reading a database that is down.
  app.onError(errorPage(log));
  return app;
}
