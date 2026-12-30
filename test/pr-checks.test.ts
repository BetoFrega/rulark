import { createHmac, generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { registerProduct } from "../src/core/products";
import { reachOf } from "../src/core/spaces";
import type { SpaceDb } from "../src/core/texts";
import type { Db } from "../src/db/client";
import { createPrChecks, type PrChecks } from "../src/pr-checks";
import { connect, send, shop, signIn } from "./ci";
import { changeRule, createRule, moveRule, recordPullRequest, takeDelta, withdrawPending } from "./core";
import { approvePending, withTestDb } from "./db";
import { failOnLog } from "./mcp-client";

const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, publicKeyEncoding: { type: "spki", format: "pem" }, privateKeyEncoding: { type: "pkcs1", format: "pem" } });
const appConfig = { id: "7", privateKey, webhookSecret: "hook-secret" };
const repository = { id: 42, full_name: shop.name };
const RULARK = "https://rulark.test";

interface Posted {
  name: string;
  head_sha: string;
  conclusion: string;
  output: { title: string; summary: string };
}

interface Open {
  number: number;
  body: string | null;
  head: { sha: string };
  base: { ref: string };
}

let db: SpaceDb;
let close: () => Promise<void>;
let checks: PrChecks;
let posted: Posted[];
let open: Open[];
let installed: boolean;
let waiting: ((db: Db) => Promise<void>)[];

// GitHub, as far as the app calls it.
const github: typeof fetch = async (input, init) => {
  const path = new URL(String(input)).pathname;
  if (path === `/repos/${shop.name}/installation`) return installed ? Response.json({ id: 9 }) : new Response("", { status: 404 });
  if (path === "/app/installations/9/access_tokens") return Response.json({ token: "installation-token" });
  if (path === `/repos/${shop.name}/pulls`) return Response.json(open);
  if (path === `/repos/${shop.name}/check-runs`) {
    posted.push(JSON.parse(String(init?.body)) as Posted);
    return Response.json({}, { status: 201 });
  }
  throw new Error(`unexpected call to ${path}`);
};

const pullRequest = (body: string, number = 12): Open => ({ number, body, head: { sha: `sha-${number}` }, base: { ref: "main" } });

async function deliver(event: string, payload: object, secret = appConfig.webhookSecret): Promise<number> {
  const body = JSON.stringify({ installation: { id: 9 }, repository, ...payload });
  const app = createApp({ db, log: failOnLog, signIn, prChecks: checks });
  const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  const response = await app.fetch(new Request(`${RULARK}/github-webhook`, { method: "POST", headers: { "content-type": "application/json", "x-github-event": event, "x-hub-signature-256": signature }, body }));
  return response.status;
}

async function opened(body: string): Promise<Posted> {
  expect(await deliver("pull_request", { action: "opened", pull_request: pullRequest(body) })).toBe(204);
  expect(posted).toHaveLength(1);
  return posted.pop()!;
}

// The work that waits for the response of the request that asked for it.
async function afterwards() {
  for (const work of waiting.splice(0)) await work(db);
}

async function rule(sentence = "Refunds take 5 days."): Promise<string> {
  return (await createRule(db, { product: "SHOP", area: "Checkout", sentence })).id;
}
const approved = async (sentence?: string) => (await approvePending(db, await rule(sentence))).id;
async function change(id: string, sentence = "Refunds take 2 days.") {
  await changeRule(db, id, { sentence, changeReason: "Faster" });
}

// A block of its own: in the Workers runtime every test file shares one top level, and so its hooks.
describe("the Rulark check of pull requests", () => {
  beforeEach(async () => {
    ({ db, close } = await withTestDb());
    posted = [];
    open = [];
    installed = true;
    waiting = [];
    checks = createPrChecks({ app: appConfig, origin: RULARK, log: failOnLog, fetch: github, later: (work) => void waiting.push(work) });
    await connect(db);
    // A CI run proves the connection.
    await send(db, {});
  });
  afterEach(() => close());

  it("adds a check named Rulark to a pull request into main (RULARK-180 v1)", async () => {
    expect(await opened("")).toMatchObject({ name: "Rulark", head_sha: "sha-12" });
  });

  it("adds no check into another branch, or for a repository no CI run proved (RULARK-180 v1)", async () => {
    await deliver("pull_request", { action: "opened", pull_request: { ...pullRequest(""), base: { ref: "next" } } });
    await registerProduct(db, { name: "Mail", prefix: "MAIL" });
    await connect(db, "MAIL", "acme/mail");
    await deliver("pull_request", { action: "opened", pull_request: pullRequest(""), repository: { id: 43, full_name: "acme/mail" } });
    expect(posted).toEqual([]);
  });

  it("refuses a delivery that the app's secret did not sign", async () => {
    expect(await deliver("pull_request", { action: "opened", pull_request: pullRequest("") }, "another-secret")).toBe(401);
    expect(posted).toEqual([]);
  });

  it("judges the Implements lines and the Deltas recorded for the pull request (RULARK-181 v1)", async () => {
    const written = await approved();
    const recorded = await approved("Carts keep items for a day.");
    await takeDelta(db, recorded, { version: 1, by: "Dev" });
    await recordPullRequest(db, recorded, { version: 1, pullRequest: `https://github.com/${shop.name}/pull/12` });
    const { output } = await opened(`Implements ${written} v1`);
    expect(output.summary).toContain(`${written}](${RULARK}/rules/${written}) v1`);
    expect(output.summary).toContain(`${recorded}](${RULARK}/rules/${recorded}) v1`);
  });

  it("fails for a version no person approved (RULARK-182 v1, RULARK-188 v1)", async () => {
    const id = await approved();
    await change(id);
    const check = await opened(`Implements ${id} v1, ${id} v2`);
    expect(check).toMatchObject({ conclusion: "failure", output: { title: "1 of 2 Rule versions fail" } });
    expect(check.output.summary).toContain(`**Fails:** [${id}](${RULARK}/rules/${id}) v2. No person has approved this version.`);
    expect(check.output.summary).toContain(`**Passes:** [${id}](${RULARK}/rules/${id}) v1`);
  });

  it("fails for a withdrawn version and for an archived Rule (RULARK-182 v1)", async () => {
    const withdrawn = await approved();
    await change(withdrawn);
    await withdrawPending(db, withdrawn, { by: "Beto", reason: "Not now" });
    const archived = await approved("Carts keep items for a day.");
    await moveRule(db, archived, "archive", { by: "Beto", reason: "Dropped" });
    const { output } = await opened(`Implements ${withdrawn} v2, ${archived} v1`);
    expect(output.title).toBe("2 of 2 Rule versions fail");
    expect(output.summary).toContain("withdrawn before anyone approved it");
    expect(output.summary).toContain("The Rule is archived.");
  });

  it("fails for a Rule or version that Rulark cannot find, without a link (RULARK-183 v1)", async () => {
    const id = await approved();
    const { conclusion, output } = await opened(`Implements SHOP-999 v1, ${id} v3\nImplements ${id}`);
    expect(conclusion).toBe("failure");
    expect(output.summary).toContain("**Fails:** SHOP-999 v1. Rulark has no such Rule");
    expect(output.summary).toContain(`**Fails:** ${id} v3. The Rule has no such version.`);
    expect(output.summary).toContain("gives no version");
  });

  it("passes with a warning for an older approved version, and without one while the newer waits (RULARK-184 v1)", async () => {
    const id = await approved();
    await change(id);
    expect(await opened(`Implements ${id} v1`)).toMatchObject({ conclusion: "success", output: { title: "Every Rule version named here is approved" } });
    await approvePending(db, id);
    expect(await opened(`Implements ${id} v1`)).toMatchObject({ conclusion: "success", output: { title: "Passed with a warning: a newer version is approved" } });
  });

  it("passes and says so when the pull request names no Rule (RULARK-185 v1)", async () => {
    expect(await opened("Bump a dependency")).toMatchObject({ conclusion: "success", output: { title: "This pull request names no Rule" } });
  });

  it("shows no sentence, reason or example of a Rule (RULARK-189 v1)", async () => {
    const id = (await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Secret sentence.", reason: "Secret reason.", examples: ["Secret example."] })).id;
    expect(JSON.stringify(await opened(`Implements ${id} v1`))).not.toContain("Secret");
  });

  it("checks again after a person approves in the web app, only where the Rule is named (RULARK-186 v1)", async () => {
    const id = await rule();
    open = [pullRequest(`Implements ${id} v1`), pullRequest("Bump a dependency", 13)];
    const web = reachOf(db, { login: "local user", userId: null }, "web", undefined, (space, ids) => checks.rulesChanged(space, ids)).own;
    const reviewed = (await web((actions) => actions.getRule(id))).pending!;
    await web((actions) => actions.approveRule(id, reviewed));
    expect(posted).toEqual([]);
    await afterwards();
    expect(posted).toMatchObject([{ head_sha: "sha-12", conclusion: "success" }]);
  });

  it("checks again when the description changes (RULARK-186 v1)", async () => {
    await deliver("pull_request", { action: "edited", pull_request: pullRequest("Implements SHOP-999 v1") });
    expect(posted).toMatchObject([{ conclusion: "failure" }]);
  });

  it("checks nothing after a change while the app is not installed (RULARK-180 v1)", async () => {
    installed = false;
    open = [pullRequest("Implements SHOP-001 v1")];
    checks.rulesChanged(1, [await rule()]);
    await afterwards();
    expect(posted).toEqual([]);
  });

  it("computes the result again when someone runs the check again (RULARK-187 v1)", async () => {
    const id = await rule();
    open = [pullRequest(`Implements ${id} v1`), pullRequest(`Implements ${id} v1`, 13)];
    await approvePending(db, id);
    expect(await deliver("check_run", { action: "rerequested", check_run: { head_sha: "sha-12" } })).toBe(204);
    expect(posted).toMatchObject([{ head_sha: "sha-12", conclusion: "success" }]);
  });
});
