// The Worker of Rulark Cloud: the Worker of a hosted Rulark, plus what only Rulark Cloud has (ADR 0008).
import { getSessionCookie } from "better-auth/cookies";
import { mcpResource } from "../auth";
import { createWorker, type Env } from "../entry/worker";
import { cloudExtension } from "./extension";
import { asksForHome, homeImageResponse, homeResponse } from "./home-page";

// What Rulark Cloud has besides the variables of every Rulark: whose account opens /operator.
type CloudEnv = Env & { OPERATOR_GITHUB_ID?: string };

export default createWorker(async (request, signIn, answer) => {
  if (!asksForHome(request)) return homeImageResponse(request) ?? answer();
  // Without a cookie nobody is signed in, so a visitor costs no database connection.
  if (!getSessionCookie(request)) return homeResponse(mcpResource(signIn));
  const response = await answer();
  // The cookie outlives its session: the app asks this person to sign in, so they see the home page too.
  return response.headers.get("location")?.startsWith("/sign-in") ? homeResponse(mcpResource(signIn)) : response;
}, (env) => cloudExtension((env as CloudEnv).OPERATOR_GITHUB_ID?.trim() ?? ""));
