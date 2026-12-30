import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { Db } from "./db/client";
import { describeError, type Log } from "./log";
import type { PrChecks } from "./pr-checks";

export const GITHUB_WEBHOOK_PATH = "/github-webhook";

const id = z.number().int().positive();
const delivered = z.object({ installation: z.object({ id }), repository: z.object({ id, full_name: z.string() }) });
const PULL_REQUEST_ACTIONS = ["opened", "reopened", "synchronize", "edited"];
const pullRequestEvent = delivered.extend({
  pull_request: z.object({ number: id, body: z.string().nullable(), head: z.object({ sha: z.string() }), base: z.object({ ref: z.string() }) }),
});
// GitHub sends these when someone asks to run a check of the app again.
const headOf = z.object({ head_sha: z.string() });
const rerunEvent = delivered.extend({ check_run: headOf.optional(), check_suite: headOf.optional() });

// Receives what GitHub tells the app. GitHub signs each delivery with the secret of the app's webhook:
// https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries
export function createGitHubWebhookApp({ db, checks, log }: { db: Db; checks: PrChecks; log: Log }): Hono {
  // GitHub sends at most 25 MB, and the whole body is read before its signature can be checked.
  return new Hono().post(GITHUB_WEBHOOK_PATH, bodyLimit({ maxSize: 25 * 1024 * 1024 }), async (c) => {
    const body = await c.req.text();
    if (!(await signedBy(checks.webhookSecret, body, c.req.header("x-hub-signature-256")))) return c.text("Send a delivery signed with the webhook secret of this Rulark's GitHub App.", 401);
    if (!c.req.header("content-type")?.startsWith("application/json")) return c.text("Set the content type of the app's webhook to application/json.", 415);

    const event = c.req.header("x-github-event");
    let repository: string | undefined;
    try {
      const payload = JSON.parse(body) as { action?: string };
      if (event === "pull_request" && PULL_REQUEST_ACTIONS.includes(payload.action ?? "")) {
        const found = pullRequestEvent.parse(payload);
        repository = found.repository.full_name;
        await checks.onPullRequest(db, { installation: found.installation.id, repository: found.repository, pullRequest: found.pull_request });
      } else if ((event === "check_run" || event === "check_suite") && payload.action === "rerequested") {
        const found = rerunEvent.parse(payload);
        repository = found.repository.full_name;
        await checks.onRerun(db, { installation: found.installation.id, repository: found.repository, headSha: headOf.parse(found[event]).head_sha });
      }
    } catch (error) {
      // GitHub lists the delivery under this id, where it can be sent again.
      log("pr_check.delivery_failed", { delivery: c.req.header("x-github-delivery"), event, repository, error: describeError(error) });
      return c.text("Rulark could not handle this delivery.", 500);
    }
    return c.body(null, 204);
  });
}

// signature: "sha256=" and the HMAC of the body in hexadecimal. Web Crypto compares in constant time.
async function signedBy(secret: string, body: string, signature = ""): Promise<boolean> {
  const hex = /^sha256=([0-9a-f]{64})$/.exec(signature)?.[1];
  if (!hex) return false;
  const bytes = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", bytes.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
  return crypto.subtle.verify("HMAC", key, Uint8Array.from(hex.match(/../g)!, (pair) => parseInt(pair, 16)), bytes.encode(body));
}
