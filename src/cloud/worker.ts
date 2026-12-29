// The Worker of Rulark Cloud: the Worker of a hosted Rulark, plus what only Rulark Cloud has (ADR 0008).
import { getSessionCookie } from "better-auth/cookies";
import { mcpResource } from "../auth";
import { createWorker } from "../entry/worker";
import { cloudExtension } from "./extension";
import { asksForHome, homeResponse } from "./home-page";

export default createWorker(async (request, signIn, answer) => {
  if (!asksForHome(request)) return answer();
  // Without a cookie nobody is signed in, so a visitor costs no database connection.
  if (!getSessionCookie(request)) return homeResponse(mcpResource(signIn));
  const response = await answer();
  // The cookie outlives its session: the app asks this person to sign in, so they see the home page too.
  return response.headers.get("location")?.startsWith("/sign-in") ? homeResponse(mcpResource(signIn)) : response;
}, (env) => cloudExtension((env as { OPERATOR_GITHUB_ID?: string }).OPERATOR_GITHUB_ID?.trim() ?? ""));
