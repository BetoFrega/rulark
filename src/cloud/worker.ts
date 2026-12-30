// The Worker of Rulark Cloud: the Worker of a hosted Rulark, plus what only Rulark Cloud has (ADR 0008).
import { getSessionCookie } from "better-auth/cookies";
import pg from "pg";
import { mcpResource } from "../auth";
import { createDb } from "../db/client";
import { createWorker, emailSender, type Env, signInConfig } from "../entry/worker";
import { describeError, logToStderr } from "../log";
import { sendTermsNotices } from "./agreements";
import { cloudExtension } from "./extension";
import { asksForHome, homeResponse } from "./home-page";
import { TERMS, today } from "./terms";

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

export default {
  ...worker,
  // The hourly run of wrangler.jsonc's cron trigger (CLOUD-040).
  async scheduled(_controller: unknown, env: CloudEnv): Promise<void> {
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
    } finally {
      await client.end();
    }
  },
};
