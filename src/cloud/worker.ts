// The Worker of Rulark Cloud: the Worker of a hosted Rulark, plus what only Rulark Cloud has (ADR 0008).
import { getSessionCookie } from "better-auth/cookies";
import { mcpResource } from "../auth";
import { type Additions, createWorker } from "../entry/worker";
import { asksForHome, homeResponse } from "./home-page";
import { plans } from "./plans";
import { SpaceNotice } from "./space-notice";

const handle: NonNullable<Additions["handle"]> = async (request, signIn, answer) => {
  if (!asksForHome(request)) return answer();
  // Without a cookie nobody is signed in, so a visitor costs no database connection.
  if (!getSessionCookie(request)) return homeResponse(mcpResource(signIn));
  const response = await answer();
  // The cookie outlives its session: the app asks this person to sign in, so they see the home page too.
  return response.headers.get("location")?.startsWith("/sign-in") ? homeResponse(mcpResource(signIn)) : response;
};

export default createWorker({ handle, spaceNotice: SpaceNotice(), limits: plans });
