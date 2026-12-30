// The Worker of Rulark Cloud: the Worker of a hosted Rulark, plus what only Rulark Cloud has (ADR 0008).
import { getSessionCookie } from "better-auth/cookies";
import pg from "pg";
import { mcpResource } from "../auth";
import { createWorker, type Env, type Worker } from "../entry/worker";
import { createDb } from "../db/client";
import { describeError, logToStderr } from "../log";
import { cloudExtension } from "./extension";
import { asksForHome, homeResponse } from "./home-page";
import { eraseStale } from "./waitlist";

// What Rulark Cloud has besides the variables of every Rulark: whose account opens /operator.
type CloudEnv = Env & { OPERATOR_GITHUB_ID?: string };

const worker = createWorker(async (request, signIn, answer) => {
  if (!asksForHome(request)) return answer();
  // Without a cookie nobody is signed in, so a visitor costs no database connection.
  if (!getSessionCookie(request)) return homeResponse(mcpResource(signIn));
  const response = await answer();
  // The cookie outlives its session: the app asks this person to sign in, so they see the home page too.
  return response.headers.get("location")?.startsWith("/sign-in") ? homeResponse(mcpResource(signIn)) : response;
}, (env) => cloudExtension((env as CloudEnv).OPERATOR_GITHUB_ID?.trim() ?? ""));

// What the cron trigger of wrangler.jsonc runs once a day: Rulark Cloud erases by itself (CLOUD-042).
async function eraseDaily(env: Env): Promise<void> {
  const client = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
  try {
    await client.connect();
    const erased = await eraseStale(createDb(client));
    if (erased) logToStderr("waitlist.erased", { erased });
  } catch (error) {
    logToStderr("waitlist.erase_failed", { error: describeError(error) });
    throw error;
  } finally {
    await client.end();
  }
}

const rularkCloud: Worker = { ...worker, scheduled: (_event, env) => eraseDaily(env) };
export default rularkCloud;
