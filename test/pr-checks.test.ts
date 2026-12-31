import { createHmac, generateKeyPairSync } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app";
import { chooseChecks, registerProduct, restrictProduct } from "../src/core/products";
import { reachOf } from "../src/core/spaces";
import type { SpaceDb } from "../src/core/texts";
import type { Db } from "../src/db/client";
import { createPrChecks, type PrChecks } from "../src/pr-checks";
import { connect, send, shop, signIn } from "./ci";
import { changeRule, createRule, moveRule, recordPullRequest, releaseDelta, takeDelta, withdrawPending } from "./core";
import { approvePending, withTestDb } from "./db";
import { connectMcp, failOnLog } from "./mcp-client";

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
// The scope asked for each installation token.
let scopes: unknown[];
// The head commits whose check GitHub refuses.
let refused: string[];
let open: Open[];
let installed: boolean;
let waiting: ((db: Db) => Promise<void>)[];

// GitHub, as far as the app calls it.
const github: typeof fetch = async (input, init) => {
  const path = new URL(String(input)).pathname;
  if (path === `/repos/${shop.name}/installation`) return installed ? Response.json({ id: 9 }) : new Response("", { status: 404 });
  if (path === "/app/installations/9/access_tokens") {
    scopes.push(JSON.parse(String(init?.body)));
    return Response.json({ token: "installation-token" });
  }
  const one = new RegExp(`^/repos/${shop.name}/pulls/(\\d+)$`).exec(path);
  if (one) return Response.json(open.find((pr) => pr.number === Number(one[1])));
  if (path === `/repos/${shop.name}/pulls`) return Response.json(open);
  if (path === `/repos/${shop.name}/check-runs`) {
    const check = JSON.parse(String(init?.body)) as Posted;
    if (refused.includes(check.head_sha)) return new Response("", { status: 422 });
    posted.push(check);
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

// GitHub holds the pull request and delivers that it changed.
async function delivered(body: string, action = "opened"): Promise<void> {
  open = [pullRequest(body)];
  expect(await deliver("pull_request", { action, pull_request: open[0] })).toBe(204);
}

async function opened(body: string): Promise<Posted> {
  await delivered(body);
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
    scopes = [];
    refused = [];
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
    open = [{ ...pullRequest(""), base: { ref: "next" } }];
    await deliver("pull_request", { action: "opened", pull_request: open[0] });
    await registerProduct(db, { name: "Mail", prefix: "MAIL" });
    await connect(db, "MAIL", "acme/mail");
    await deliver("pull_request", { action: "opened", pull_request: pullRequest(""), repository: { id: 43, full_name: "acme/mail" } });
    expect(posted).toEqual([]);
  });

  it("refuses a delivery that the app's secret did not sign", async () => {
    expect(await deliver("pull_request", { action: "opened", pull_request: pullRequest("") }, "another-secret")).toBe(401);
    expect(posted).toEqual([]);
  });

  it("judges the Implements lines and the Deltas recorded for the pull request, until they are released (RULARK-181 v2)", async () => {
    const written = await approved();
    const recorded = await approved("Carts keep items for a day.");
    await takeDelta(db, recorded, { version: 1, by: "Dev" });
    await recordPullRequest(db, recorded, { version: 1, pullRequest: `https://github.com/${shop.name}/pull/12` });
    const { output } = await opened(`Implements ${written} v1`);
    expect(output.summary).toContain(`${written}](${RULARK}/rules/${written}) v1`);
    expect(output.summary).toContain(`${recorded}](${RULARK}/rules/${recorded}) v1`);
    await releaseDelta(db, recorded, { version: 1, by: "Dev", reason: "Not this one" });
    expect((await opened(`Implements ${written} v1`)).output.summary).not.toContain(recorded);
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

  it("fails once the approval is withdrawn, also for a version only an agent told of (RULARK-182 v1, RULARK-186 v1)", async () => {
    const id = await approved();
    await takeDelta(db, id, { version: 1, by: "Dev" });
    await recordPullRequest(db, id, { version: 1, pullRequest: `https://github.com/${shop.name}/pull/12` });
    open = [pullRequest("")];
    await reachOf(db, { login: "local", userId: null }, "web", undefined, undefined, undefined, checks.refreshProducts).own((space) => space.withdrawApproval(id, { version: 1, reason: "Wrong" }));
    await afterwards();
    expect(posted).toMatchObject([{ conclusion: "failure", output: { summary: expect.stringContaining("The approval of this version was withdrawn.") } }]);
  });

  it("fails for a Rule or version that Rulark cannot find, without a link (RULARK-183 v1)", async () => {
    const id = await approved();
    const { conclusion, output } = await opened(`Implements SHOP-999 v1, ${id} v3\nImplements ${id}`);
    expect(conclusion).toBe("failure");
    expect(output.summary).toContain("**Fails:** SHOP-999 v1. Rulark has no such Rule");
    expect(output.summary).toContain(`**Fails:** ${id} v3. The Rule has no such version.`);
    expect(output.summary).toContain("gives no version");
  });

  it("fails for an older approved version once the newer one is approved, not while it waits (RULARK-184 v2)", async () => {
    const id = await approved();
    await change(id);
    expect(await opened(`Implements ${id} v1`)).toMatchObject({ conclusion: "success", output: { title: "Every Rule version named here is approved" } });
    await approvePending(db, id);
    expect(await opened(`Implements ${id} v1`)).toMatchObject({ conclusion: "failure", output: { summary: expect.stringContaining("v2 is newer and approved too.") } });
  });

  it("passes and says so when the pull request names no Rule (RULARK-185 v1)", async () => {
    expect(await opened("Bump a dependency")).toMatchObject({ conclusion: "success", output: { title: "This pull request names no Rule" } });
  });

  it("passes an older approved version with a warning for a product that chose so (RULARK-184 v2)", async () => {
    const id = await approved();
    await change(id);
    await approvePending(db, id);
    await chooseChecks(db, "SHOP", { checkPassesOlderVersions: true, checkFailsWithoutRule: false });
    expect(await opened(`Implements ${id} v1`)).toMatchObject({ conclusion: "success", output: { title: "Passed with a warning: a newer version is approved" } });
  });

  it("fails a pull request that names no Rule when a product of the repository asks for one, and names it (RULARK-185 v2)", async () => {
    await registerProduct(db, { name: "Till", prefix: "TILL" });
    await connect(db, "TILL");
    await chooseChecks(db, "TILL", { checkPassesOlderVersions: false, checkFailsWithoutRule: true });
    expect(await opened("Bump a dependency")).toMatchObject({ conclusion: "failure", output: { summary: expect.stringContaining("Till asks every pull request to name a Rule.") } });
    await restrictProduct(db, "TILL", true);
    const { output } = await opened("Bump a dependency");
    expect(output.summary).toContain("A product connected to this repository asks every pull request");
    expect(output.summary).not.toContain("Till");
  });

  it("shows no sentence, reason or example of a Rule (RULARK-189 v1)", async () => {
    const id = (await createRule(db, { product: "SHOP", area: "Checkout", sentence: "Secret sentence.", reason: "Secret reason.", examples: ["Secret example."] })).id;
    expect(JSON.stringify(await opened(`Implements ${id} v1`))).not.toContain("Secret");
  });

  it("asks for a token for that repository alone, to write checks and read pull requests", async () => {
    await opened("");
    expect(scopes).toEqual([{ repository_ids: [42], permissions: { checks: "write", pull_requests: "read" } }]);
  });

  it("counts a product that typed the name of a proved repository (RULARK-183 v1)", async () => {
    await registerProduct(db, { name: "Till", prefix: "TILL" });
    await connect(db, "TILL");
    const id = (await approvePending(db, (await createRule(db, { product: "TILL", area: "Till", sentence: "A till closes at night." })).id)).id;
    expect(await opened(`Implements ${id} v1`)).toMatchObject({ conclusion: "success" });
  });

  it("judges the description as it is now, not as an older delivery had it (RULARK-186 v1)", async () => {
    open = [pullRequest("Bump a dependency")];
    await deliver("pull_request", { action: "edited", pull_request: pullRequest("Implements SHOP-999 v1") });
    expect(posted).toMatchObject([{ output: { title: "This pull request names no Rule" } }]);
  });

  it("checks again when the description changes (RULARK-186 v1)", async () => {
    await delivered("Implements SHOP-999 v1", "edited");
    expect(posted).toMatchObject([{ conclusion: "failure" }]);
  });

  it("checks again after a person approves in the web app (RULARK-186 v1)", async () => {
    const id = await rule();
    open = [pullRequest(`Implements ${id} v1`)];
    const web = createApp({ db, log: failOnLog, prChecks: checks });
    const page = await (await web.request(`/rules/${id}`)).text();
    const reviewed = /name="reviewed" value="([^"]*)"/.exec(page)![1]!.replaceAll("&quot;", '"');
    const response = await web.request(`/rules/${id}/approve`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin: "http://localhost" }, body: new URLSearchParams({ reviewed }).toString() });
    expect(response.status).toBe(303);
    expect(posted).toEqual([]);
    await afterwards();
    expect(posted).toMatchObject([{ head_sha: "sha-12", conclusion: "success" }]);
  });

  it("checks again after an agent records a pull request over MCP, the one it left included (RULARK-186 v1)", async () => {
    const id = await approved();
    await takeDelta(db, id, { version: 1, by: "Dev" });
    await recordPullRequest(db, id, { version: 1, pullRequest: `https://github.com/${shop.name}/pull/12` });
    open = [pullRequest(""), pullRequest("", 13)];
    const agent = await connectMcp({ db, log: failOnLog, prChecks: checks });
    await agent.callTool({ name: "record_pull_request", arguments: { id, version: 1, pullRequest: `https://github.com/${shop.name}/pull/13` } });
    await afterwards();
    expect(posted).toMatchObject([
      { head_sha: "sha-12", output: { title: "This pull request names no Rule" } },
      { head_sha: "sha-13", output: { title: "Every Rule version named here is approved" } },
    ]);
  });

  it("checks the others when GitHub refuses the check of one", async () => {
    const events: string[] = [];
    checks = createPrChecks({ app: appConfig, origin: RULARK, log: (event) => void events.push(event), fetch: github, later: (work) => void waiting.push(work) });
    open = [pullRequest(""), pullRequest("", 13)];
    refused = ["sha-12"];
    checks.refreshProducts(1, ["SHOP"]);
    await afterwards();
    expect(posted).toMatchObject([{ head_sha: "sha-13" }]);
    expect(events).toEqual(["pr_check.failed"]);
  });

  it("checks nothing after a change while the app is not installed (RULARK-180 v1)", async () => {
    installed = false;
    open = [pullRequest("Implements SHOP-001 v1")];
    checks.refreshProducts(1, ["SHOP"]);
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
