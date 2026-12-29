// The Worker of Rulark Cloud: the Worker of a hosted Rulark, plus what only Rulark Cloud has (ADR 0008).
import { getSessionCookie } from "better-auth/cookies";
import { mcpResource } from "../auth";
import { createWorker } from "../entry/worker";
import { asksForHome, homeResponse } from "./home-page";
import { asksForPublicRules, PUBLIC_PATH, publicResponse } from "./public-pages";
import { edgeCache, type SnapshotCache } from "./snapshot-cache";

// Browsers and crawlers ask for these on their own. Rulark has neither, and saying so must not wake the database.
const ABSENT = new Set(["/favicon.ico", "/robots.txt"]);

let cache: SnapshotCache | undefined;

export default createWorker(async (request, signIn, answer, instance) => {
  const { pathname } = new URL(request.url);
  if (ABSENT.has(pathname)) return new Response(null, { status: 404, headers: { "cache-control": "max-age=86400" } });
  // The public Rules are the same for everyone, so this looks for no session.
  if (asksForPublicRules(request)) return publicResponse(request, instance, (cache ??= edgeCache(`${signIn.baseUrl}${PUBLIC_PATH}.json`)));
  if (!asksForHome(request)) return answer();
  // Without a cookie nobody is signed in, so a visitor costs no database connection.
  if (!getSessionCookie(request)) return homeResponse(mcpResource(signIn));
  const response = await answer();
  // The cookie outlives its session: the app asks this person to sign in, so they see the home page too.
  return response.headers.get("location")?.startsWith("/sign-in") ? homeResponse(mcpResource(signIn)) : response;
});
