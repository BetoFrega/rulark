// The Worker of Rulark Cloud: the Worker of a hosted Rulark, plus what only Rulark Cloud has (ADR 0008).
import { getSessionCookie } from "better-auth/cookies";
import pg from "pg";
import { mcpResource } from "../auth";
import { createDb } from "../db/client";
import { createWorker, emailSender, type Env, signInConfig, type Worker } from "../entry/worker";
import { describeError, logToStderr } from "../log";
import { sendTermsNotices } from "./agreements";
import { cloudExtension } from "./extension";
import type { MemberLimit } from "../core/limits";
import { asksForHome, homeResponse } from "./home-page";
import { TERMS, today } from "./terms";
import { cloudMemberLimit } from "./member-limit";
import { eraseStale } from "./waitlist";

// What Rulark Cloud has besides the variables of every Rulark: whose account opens /operator, and the spaces with a
// limit of members of their own.
type CloudEnv = Env & { OPERATOR_GITHUB_ID?: string; SPACE_MEMBER_LIMITS?: string };

// Read once in each instance, so that an entry that cannot be read is logged once and not on every request.
let read: { setting: string | undefined; limit: MemberLimit } | undefined;
function memberLimit(setting: string | undefined): MemberLimit {
  if (!read || read.setting !== setting) read = { setting, limit: cloudMemberLimit(setting, (entry) => logToStderr("member_limit.ignored", { entry })) };
  return read.limit;
}

const worker = createWorker(async (request, signIn, answer) => {
  if (!asksForHome(request)) return answer();
  // Without a cookie nobody is signed in, so a visitor costs no database connection.
  if (!getSessionCookie(request)) return homeResponse(mcpResource(signIn));
  const response = await answer();
  // The cookie outlives its session: the app asks this person to sign in, so they see the home page too.
  return response.headers.get("location")?.startsWith("/sign-in") ? homeResponse(mcpResource(signIn)) : response;
}, (env) => cloudExtension((env as CloudEnv).OPERATOR_GITHUB_ID?.trim() ?? "", memberLimit((env as CloudEnv).SPACE_MEMBER_LIMITS)));

// Emails people about a version of the Terms that is published and not yet in effect (CLOUD-040).
async function noticeDaily(env: Env): Promise<void> {
  // Without a version waiting to take effect there is nothing to send, and the database can stay asleep.
  if (!TERMS.some((v) => v.effectiveOn > today())) return;
  const sendEmail = emailSender(env);
  if (!sendEmail) return logToStderr("terms.notice_run_failed", { reason: "no email service" });
  const client = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
  try {
    await client.connect();
    await sendTermsNotices({ db: createDb(client), versions: TERMS, sendEmail, log: logToStderr, baseUrl: signInConfig(env).baseUrl });
  } catch (error) {
    logToStderr("terms.notice_run_failed", { error: describeError(error) });
    throw error;
  } finally {
    await client.end();
  }
}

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

// Each run goes on when another fails.
const rularkCloud: Worker = {
  ...worker,
  async scheduled(event, env) {
    const runs = await Promise.allSettled([worker.scheduled(event, env), eraseDaily(env), noticeDaily(env)]);
    const failed = runs.find((run) => run.status === "rejected");
    if (failed) throw failed.reason;
  },
};
export default rularkCloud;
