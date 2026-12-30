import { Hono } from "hono";
import { z } from "zod";
import type { Db } from "./db/client";
import type { PrChecks } from "./pr-checks";

export const GITHUB_WEBHOOK_PATH = "/github-webhook";

const id = z.number().int().positive();
const delivered = z.object({ installation: z.object({ id }), repository: z.object({ id, full_name: z.string() }) });
const pullRequestEvent = delivered.extend({
  action: z.enum(["opened", "reopened", "synchronize", "edited"]),
  pull_request: z.object({ number: id, body: z.string().nullable(), head: z.object({ sha: z.string() }), base: z.object({ ref: z.string() }) }),
});
// GitHub sends these when someone asks to run a check of the app again.
const headOf = z.object({ head_sha: z.string() });
const rerunEvent = delivered.extend({ action: z.literal("rerequested"), check_run: headOf.optional(), check_suite: headOf.optional() });

// Receives what GitHub tells the app. GitHub signs each delivery with the secret of the app's webhook:
// https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries
export function createGitHubWebhookApp({ db, checks }: { db: Db; checks: PrChecks }): Hono {
  return new Hono().post(GITHUB_WEBHOOK_PATH, async (c) => {
    const body = await c.req.text();
    if (!(await signedBy(checks.webhookSecret, body, c.req.header("x-hub-signature-256")))) return c.text("Send a delivery signed with the webhook secret of this Rulark's GitHub App.", 401);

    const event = c.req.header("x-github-event");
    const payload: unknown = JSON.parse(body);
    if (event === "pull_request") {
      const found = pullRequestEvent.safeParse(payload);
      if (found.success) await checks.onPullRequest(db, { installation: found.data.installation.id, repository: found.data.repository, pullRequest: found.data.pull_request });
    } else if (event === "check_run" || event === "check_suite") {
      const found = rerunEvent.safeParse(payload);
      const headSha = found.data?.[event]?.head_sha;
      if (found.success && headSha) await checks.onRerun(db, { installation: found.data.installation.id, repository: found.data.repository, headSha });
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
