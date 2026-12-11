import { Hono } from "hono";
import { requireMcpAuth } from "@better-auth/mcp";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { allowedLogin, AUTH_BASE_PATH, createAuth, mcpResource, type SignInConfig } from "./auth";
import type { Db } from "./db/client";
import type { Log } from "./log";
import { createMcpServer } from "./mcp/server";
import { createWebApp, errorPage, LOCAL_APPROVER, notFoundPage, type WebEnv } from "./web/routes";
import { createConsentApp, createSignInApp, requireSignIn } from "./web/sign-in";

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

// Without signIn (the Node entries, on localhost) nobody signs in. With it (the Workers entry), every route
// below needs a signed-in, allowlisted GitHub login, except the sign-in pages and Better Auth's endpoints (ADR 0003).
export function createApp({ db, log, signIn }: { db: Db; log: Log; signIn?: SignInConfig }): Hono<WebEnv> {
  const mcp = createMcpHandler(() => createMcpServer({ db, log }));
  const app = new Hono<WebEnv>();
  if (signIn) {
    const auth = createAuth(db, signIn, log);
    // Better Auth starts reading the database as soon as it is created. Every request waits for that, so it never
    // outlives the request's database connection.
    app.use(async (_c, next) => {
      await auth.$context;
      await next();
    });
    for (const [method, path] of AUTH_ROUTES) app.on(method, path, (c) => auth.handler(c.req.raw));
    const protectedMcp = requireMcpAuth(
      auth,
      async (request, claims) => {
        const user = claims.sub ? await (await auth.$context).internalAdapter.findUserById(claims.sub) : null;
        if (!allowedLogin(signIn, user)) return new Response("This GitHub account is not on Rulark's allowlist.", { status: 403 });
        return mcp.fetch(request);
      },
      { resource: mcpResource(signIn) },
    );
    app.all("/mcp", (c) => protectedMcp(c.req.raw));
    app.route("/", createSignInApp(auth, log));
    app.use(requireSignIn(auth, signIn));
    app.route("/", createConsentApp(auth, log));
  } else {
    app.all("/mcp", (c) => mcp.fetch(c.req.raw));
    app.use(async (c, next) => {
      c.set("approver", LOCAL_APPROVER);
      await next();
    });
  }
  app.route("/", createWebApp({ db, log }));
  app.notFound(notFoundPage);
  // For faults in the middleware above, such as the sign-in check reading a database that is down.
  app.onError(errorPage(log));
  return app;
}
