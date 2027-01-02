// The Worker of Rulark Cloud: the Worker of a hosted Rulark, plus what only Rulark Cloud has (ADR 0008).
import { getSessionCookie } from "better-auth/cookies";
import { mcpResource } from "../auth";
import { createWorker, type Database, type Env, type Open, openPostgres, type Worker } from "../entry/worker";
import { cloudExtension } from "./extension";
import type { MemberLimit } from "../core/limits";
import { describeError, logToStderr } from "../log";
import { asksForHome, homeResponse } from "./home-page";
import { cloudMemberLimit } from "./member-limit";
import { eraseStale } from "./waitlist";

export { PersonLimit } from "../entry/person-limit";

// Only keeps the objects of the spaces, which the Worker on D1 uses (src/cloud/d1-worker.ts), when this one runs in its place.
// Without the class, Cloudflare refuses the deploy. Delete with PostgreSQL.
export class Space {}

// What Rulark Cloud has besides the variables of every Rulark: whose account opens /operator, and the spaces with a
// limit of members of their own.
export type CloudEnv = Env & { OPERATOR_GITHUB_ID?: string; SPACE_MEMBER_LIMITS?: string };

// Read once in each instance, so that an entry that cannot be read is logged once and not on every request.
let read: { setting: string | undefined; limit: MemberLimit } | undefined;
export function memberLimit(setting: string | undefined): MemberLimit {
  if (!read || read.setting !== setting) read = { setting, limit: cloudMemberLimit(setting, (entry) => logToStderr("member_limit.ignored", { entry })) };
  return read.limit;
}

const hosted = (open: Open) => createWorker(async (request, signIn, answer) => {
  if (!asksForHome(request)) return answer();
  // Without a cookie nobody is signed in, so a visitor costs no database connection.
  if (!getSessionCookie(request)) return homeResponse(mcpResource(signIn));
  const response = await answer();
  // The cookie outlives its session: the app asks this person to sign in, so they see the home page too.
  return response.headers.get("location")?.startsWith("/sign-in") ? homeResponse(mcpResource(signIn)) : response;
}, (env) => cloudExtension((env as CloudEnv).OPERATOR_GITHUB_ID?.trim() ?? "", memberLimit((env as CloudEnv).SPACE_MEMBER_LIMITS)), open);

// What the cron trigger runs once a day: Rulark Cloud erases by itself (CLOUD-042).
async function eraseDaily(env: Env, open: Open): Promise<void> {
  let database: Database | undefined;
  try {
    database = await open(env);
    const erased = await eraseStale(database.db);
    if (erased) logToStderr("waitlist.erased", { erased });
  } catch (error) {
    logToStderr("waitlist.erase_failed", { error: describeError(error) });
    throw error;
  } finally {
    await database?.close();
  }
}

export function createCloudWorker(open: Open): Worker {
  const worker = hosted(open);
  return {
    ...worker,
    // Each run goes on when the other fails.
    async scheduled(event, env) {
      const runs = await Promise.allSettled([worker.scheduled(event, env), eraseDaily(env, open)]);
      const failed = runs.find((run) => run.status === "rejected");
      if (failed) throw failed.reason;
    },
  };
}

export default createCloudWorker(openPostgres);
