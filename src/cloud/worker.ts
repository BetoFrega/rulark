// The Worker of Rulark Cloud: the Worker of a hosted Rulark, plus what only Rulark Cloud has (ADR 0008).
import { getSessionCookie } from "better-auth/cookies";
import { mcpResource } from "../auth";
import { createWorker, type Env } from "../entry/worker";
import { logToStderr } from "../log";
import { asksForHome, homeResponse } from "./home-page";
import { cloudMemberLimit } from "./member-limit";

// What Rulark Cloud has besides the variables of every Rulark: the spaces with a limit of members of their own.
type CloudEnv = Env & { SPACE_MEMBER_LIMITS?: string };

export default createWorker(async (request, signIn, answer) => {
  if (!asksForHome(request)) return answer();
  // Without a cookie nobody is signed in, so a visitor costs no database connection.
  if (!getSessionCookie(request)) return homeResponse(mcpResource(signIn));
  const response = await answer();
  // The cookie outlives its session: the app asks this person to sign in, so they see the home page too.
  return response.headers.get("location")?.startsWith("/sign-in") ? homeResponse(mcpResource(signIn)) : response;
}, (env) => cloudMemberLimit((env as CloudEnv).SPACE_MEMBER_LIMITS, (entry) => logToStderr("member_limit.ignored", { entry })));
