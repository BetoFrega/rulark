import { eq } from "drizzle-orm";
import { generateKeyPair } from "jose";
import { setSpaceBlocked } from "../src/core/blocks";
import { statusEvidence } from "../src/db/space-schema";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SpaceDb } from "../src/core/texts";
import { createApp } from "../src/app";
import { disconnectRepository, listProducts, registerProduct } from "../src/core/products";
import { getRule } from "../src/core/rules";
import { connect, mail, merged, post, report, send, shop, token } from "./ci";
import { approvePending, withTestDb } from "./db";
import { connectMcp, failOnLog } from "./mcp-client";
import { releaseDelta, takeDelta, changeRule, createRule, recordPullRequest } from "./core";

let db: SpaceDb;
let close: () => Promise<void>;
// A Rule approved at v1.
let id: string;

async function approvedRule(sentence: string): Promise<string> {
  return (await approvePending(db, (await createRule(db, { product: "SHOP", area: "Checkout", sentence })).id)).id;
}
async function approveV2() {
  await changeRule(db, id, { sentence: "Refunds take 2 days.", changeReason: "Faster" });
  await approvePending(db, id);
}
const marks = async (rule = id) => (await getRule(db, rule)).marks;
const pullRequest = (number: number, repository = shop) => `https://github.com/${repository.name}/pull/${number}`;
const none = { merged: null, deployed: null, tested: null };
const implementsV1 = () => merged(12, `Implements ${id} v1`);
const passed = (name: string) => ({ name, passed: true });
const failed = (name: string) => ({ name, passed: false });

// A block of its own: in the Workers runtime every test file shares one top level, and so its hooks.
describe("status evidence", () => {
  beforeEach(async () => {
    ({ db, close } = await withTestDb());
    await connect(db);
    id = await approvedRule("Refunds take 5 days.");
  });
  afterEach(() => close());

  describe("Merged, from an Implements line", () => {
    it("names the version and links the pull request (RULARK-020 v2, RULARK-025 v1)", async () => {
      expect(await send(db, { pullRequests: [implementsV1()] })).toEqual([]);
      expect(await marks()).toEqual({ ...none, merged: { version: 1, url: pullRequest(12), outdated: false, approvalWithdrawn: false } });
    });

    it("needs the line: a mention is not enough (RULARK-020 v2)", async () => {
      const mentions = [`Fixes a typo near ${id} v1`, `<!-- Implements ${id} v1 -->`, `~~~\nImplements ${id} v1\n~~~`, `\`\`\`\`\n\`\`\`\nImplements ${id} v1\n\`\`\`\n\`\`\`\``, `\`\`\`\nImplements ${id} v1`, `<!--\nImplements ${id} v1`];
      expect(await send(db, { pullRequests: mentions.map((text, i) => merged(i + 1, text)) })).toEqual([]);
      expect(await marks()).toEqual(none);
    });

    it("needs the version, and counts once someone adds it (RULARK-020 v2)", async () => {
      expect(await send(db, { pullRequests: [merged(12, `Implements ${id}`)] })).toEqual([`Pull request #12: ${id} has no version, as in ${id} v1.`]);
      expect(await marks()).toEqual(none);
      await send(db, { pullRequests: [implementsV1()] });
      expect((await marks()).merged?.version).toBe(1);
    });

    it("reads several Rules on a line, linked or not", async () => {
      const second = await approvedRule("Shipping is free.");
      await send(db, { pullRequests: [merged(12, `Summary\r\n\r\n\`\`\`\ncode\n\`\`\`\n\n- Implements [${id} v1](https://rulark.test/rules/${id}), ${second} v1\r\n`)] });
      expect([(await marks()).merged?.version, (await marks(second)).merged?.version]).toEqual([1, 1]);
    });

    it("names each unknown Rule and version for the CI log, and changes nothing for them", async () => {
      expect(await send(db, { pullRequests: [merged(12, `Implements SHOP-99999 v1, ${id} v7`)] })).toEqual([
        "Pull request #12: SHOP-99999 does not exist.",
        `Pull request #12: ${id} has no v7.`,
      ]);
      expect(await marks()).toEqual(none);
    });

    it("links the first pull request merged, and stays the same when the CI sends the evidence again", async () => {
      const evidence = { pullRequests: [merged(14, `Implements ${id} v1`, "2026-12-21T10:00:00Z"), implementsV1()] };
      await send(db, evidence);
      const before = await marks();
      await send(db, evidence);
      expect(before.merged?.url).toBe(pullRequest(12));
      expect(await marks()).toEqual(before);
    });
  });

  describe("Merged, from the pull request an agent recorded (RULARK-021 v1)", () => {
    beforeEach(async () => {
      await takeDelta(db, id, { version: 1, by: "Beto" });
    });

    it("shows once GitHub reports the merge, without an Implements line", async () => {
      await recordPullRequest(db, id, { version: 1, pullRequest: `${pullRequest(12)}/files` });
      await send(db, {});
      expect(await marks()).toEqual(none);
      await send(db, { pullRequests: [merged(12, "Faster refunds")] });
      expect((await marks()).merged).toEqual({ version: 1, url: pullRequest(12), outdated: false, approvalWithdrawn: false });
    });

    it("counts only the last pull request recorded for the Delta", async () => {
      await recordPullRequest(db, id, { version: 1, pullRequest: pullRequest(12) });
      await recordPullRequest(db, id, { version: 1, pullRequest: pullRequest(13) });
      await send(db, { pullRequests: [merged(12, "")] });
      expect(await marks()).toEqual(none);
      await send(db, { pullRequests: [merged(12, ""), merged(13, "")] });
      expect((await marks()).merged?.url).toBe(pullRequest(13));
    });

    it("is refused for a Delta nobody holds, and for an address that is no pull request", async () => {
      await expect(recordPullRequest(db, id, { version: 2, pullRequest: pullRequest(12) })).rejects.toThrow(`Nobody holds a Delta of ${id} up to v2.`);
      await expect(recordPullRequest(db, id, { version: 1, pullRequest: "https://example.com/pull/12" })).rejects.toThrow("is not the address of a GitHub pull request");
      await recordPullRequest(db, id, { version: 1, pullRequest: pullRequest(12) });
      await send(db, { pullRequests: [merged(12, "")] });
      await releaseDelta(db, id, { version: 1, by: "Beto", reason: "Not finished" });
      expect(await marks()).toEqual(none);
    });

    it("is an MCP tool", async () => {
      const client = await connectMcp({ db, log: failOnLog });
      const { structuredContent } = await client.callTool({ name: "record_pull_request", arguments: { id, version: 1, pullRequest: pullRequest(12) } });
      expect(structuredContent).toMatchObject({ id, takes: [{ toVersion: 1, pullRequest: pullRequest(12) }] });
    });
  });

  describe("Deployed (RULARK-022 v1)", () => {
    const deployment = (deploymentId: number, ...pullRequests: number[]) => ({ id: deploymentId, pullRequests });

    it("shows when the latest production deployment has the merged code, and links to it (RULARK-025 v1)", async () => {
      await send(db, { pullRequests: [implementsV1()], deployment: deployment(500, 3) });
      expect((await marks()).deployed).toBeNull();
      await send(db, { pullRequests: [implementsV1()], deployment: deployment(501, 3, 12) });
      expect((await marks()).deployed).toEqual({ version: 1, url: `https://github.com/${shop.name}/deployments/production`, outdated: false, approvalWithdrawn: false });
    });

    it("goes away when older code is deployed again, and late evidence of an earlier deployment does not bring it back", async () => {
      const pullRequests = [implementsV1()];
      await send(db, { pullRequests, deployment: deployment(501, 12) });
      await send(db, { pullRequests, deployment: deployment(502, 3) });
      expect(await marks()).toMatchObject({ merged: { version: 1 }, deployed: null });
      await send(db, { pullRequests, deployment: deployment(501, 12) });
      expect((await marks()).deployed).toBeNull();
    });
  });

  describe("Tested (RULARK-023 v1)", () => {
    it("counts underscores for the hyphen and the space in a test name, not on an Implements line (RULARK-178 v1)", async () => {
      const underscored = id.replace("-", "_");
      await send(db, { tests: [passed(`test_refunds_${underscored}_v1`), passed(`TestRefunds/${id}_v1_fast`)], pullRequests: [merged(12, `Implements ${underscored}_v1`)] });
      expect((await marks()).tested?.version).toBe(1);
      expect((await marks()).merged).toBeNull();
      await send(db, { tests: [passed(`test_${underscored}_v1`), failed(`Test_${underscored}_v1`)] }, { runId: 2 });
      expect((await marks()).tested).toBeNull();
    });

    it("shows when every test that names the version passed, and links the CI run (RULARK-025 v1)", async () => {
      await send(db, { tests: [passed(`refunds are fast (${id} v1)`), passed(`late refunds (${id} v1, SHOP-99999 v1)`)] }, { runId: 77 });
      expect(await marks()).toEqual({ ...none, tested: { version: 1, url: `https://github.com/${shop.name}/actions/runs/77`, outdated: false, approvalWithdrawn: false } });
    });

    it("does not show when one of them did not pass, or when the tests name no version", async () => {
      await send(db, { tests: [passed(`${id} v1 a`), failed(`${id} v1 b`)] });
      expect((await marks()).tested).toBeNull();
      await send(db, { tests: [passed(`${id} is fast`), passed(`${id} v10`)] }, { runId: 2 });
      expect((await marks()).tested).toBeNull();
    });

    it("counts only the latest run, also when an earlier one sends its results later", async () => {
      await send(db, { tests: [passed(`${id} v1`)] }, { runId: 8 });
      await send(db, { tests: [failed(`${id} v1`)] }, { runId: 9 });
      await send(db, { tests: [passed(`${id} v1`)] }, { runId: 8 });
      expect((await marks()).tested).toBeNull();
      await send(db, { tests: [passed(`${id} v1`)] }, { runId: 9 });
      expect((await marks()).tested?.version).toBe(1);
    });

    it("stays when a run without tests sends its evidence", async () => {
      await send(db, { tests: [passed(`${id} v1`)] });
      await send(db, {}, { runId: 2 });
      expect((await marks()).tested?.version).toBe(1);
    });
  });

  describe("the last status on the Rule list (RULARK-235 v1)", () => {
    const list = async () => (await createApp({ db, log: failOnLog }).fetch(new Request("http://rulark.test/?product=SHOP"))).text();

    it("says that none has arrived, then when the latest one did", async () => {
      expect(await list()).toContain("No status from acme/shop yet");
      await send(db, {});
      await db.update(statusEvidence).set({ receivedAt: new Date("2026-01-01T10:00:00Z") });
      await send(db, {}, { runId: 2 });
      await db.update(statusEvidence).set({ receivedAt: new Date("2026-01-02T20:06:00Z") }).where(eq(statusEvidence.runId, 2));
      const html = await list();
      expect(html).toContain('Last status from acme/shop: <time datetime="2026-01-02T20:06:00.000Z"');
      expect(html).not.toContain("No status from");
    });

    it("says nothing about status without a connected repository", async () => {
      await send(db, {});
      await disconnectRepository(db, "SHOP");
      expect(await list()).not.toMatch(/status from/);
    });
  });

  describe("the repository of the product (RULARK-086 v1)", () => {
    const all = () => ({ pullRequests: [implementsV1()], deployment: { id: 501, pullRequests: [12] }, tests: [passed(`${id} v1`)] });
    const every = { merged: { version: 1 }, deployed: { version: 1 }, tested: { version: 1 } };

    it("is the only one whose evidence counts for its Rules", async () => {
      await registerProduct(db, { name: "Mail", prefix: "MAIL" });
      await connect(db, "MAIL", mail.name);
      const fromMail = { repository: mail, product: "MAIL" };
      expect(await send(db, all(), fromMail)).toEqual([`Pull request #12: ${id} is not a Rule of Mail (MAIL).`]);
      expect(await marks()).toEqual(none);
      await send(db, all());
      await send(db, { deployment: { id: 900, pullRequests: [] }, tests: [failed(`${id} v1`)] }, { ...fromMail, runId: 9 });
      expect(await marks()).toMatchObject(every);
    });

    it("gives a product only the reports for it, not a later one for the product that had the repository before", async () => {
      await send(db, { tests: [passed(`${id} v1`)] }, { runId: 14 });
      await disconnectRepository(db, "SHOP");
      await registerProduct(db, { name: "Mail", prefix: "MAIL" });
      const letter = (await approvePending(db, (await createRule(db, { product: "MAIL", area: "Letters", sentence: "A letter has a stamp." })).id)).id;
      await connect(db, "MAIL");
      await send(db, { tests: [passed(`${letter} v1`)] }, { product: "MAIL", runId: 12 });
      expect((await marks(letter)).tested?.version).toBe(1);
    });

    it("keeps the marks when connected again, takes them away when disconnected or replaced, and brings them back once it is connected and sends again", async () => {
      await send(db, all());
      await connect(db, "SHOP", "Acme/Shop");
      expect(await marks()).toMatchObject(every);
      await disconnectRepository(db, "SHOP");
      expect(await marks()).toEqual(none);
      expect((await post(db, await token(), report(all()))).status).toBe(403);
      await connect(db, "SHOP", mail.name);
      expect(await marks()).toEqual(none);
      await connect(db);
      await send(db, {}, { runId: 2 });
      expect((await marks()).tested?.version).toBe(1);
    });
  });

  it("refuses the repository of a space the operator blocked, and takes its evidence again once unblocked (RULARK-035 v3)", async () => {
    await setSpaceBlocked(db, "SHOP", true);
    const response = await post(db, await token(), report({ pullRequests: [implementsV1()] }));
    expect(response.status).toBe(403);
    expect(await response.text()).toContain("blocked the space");
    expect(await marks()).toEqual(none);
    await setSpaceBlocked(db, "SHOP", false);
    expect(await send(db, { pullRequests: [implementsV1()] })).toEqual([]);
  });

  describe("a repository of two products (RULARK-099 v1)", () => {
    const every = { merged: { version: 1 }, deployed: { version: 1 }, tested: { version: 1 } };
    let gift: string;
    // What one run sends to both products: a pull request and tests for a Rule of each.
    const all = () => ({ pullRequests: [implementsV1(), merged(13, `Implements ${gift} v1`)], deployment: { id: 501, pullRequests: [12, 13] }, tests: [passed(`${id} v1`), passed(`${gift} v1`)] });

    beforeEach(async () => {
      await registerProduct(db, { name: "Gift Cards", prefix: "GIFT" });
      gift = (await approvePending(db, (await createRule(db, { product: "GIFT", area: "Sale", sentence: "A card never expires." })).id)).id;
      await connect(db, "GIFT");
    });

    it("gives each product the marks of its own Rules, and changes none of the other", async () => {
      await send(db, all(), { product: "GIFT" });
      expect(await marks(gift)).toMatchObject(every);
      expect(await marks()).toEqual(none);
      await send(db, all());
      expect(await marks()).toMatchObject(every);
      // A later run whose step for the other product did not send.
      await send(db, { tests: [failed(`${gift} v1`)] }, { product: "GIFT", runId: 2 });
      expect(await marks()).toMatchObject(every);
      expect((await marks(gift)).tested).toBeNull();
    });

    it("does not warn about the Implements lines of the other product, also before that one sends", async () => {
      expect(await send(db, { pullRequests: [merged(13, `Implements ${gift} v1, MAIL-001 v1`)] })).toEqual(["Pull request #13: MAIL-001 is not a Rule of Bookshop (SHOP)."]);
    });

    it("keeps the marks of one product when the other disconnects it", async () => {
      await send(db, all());
      await send(db, all(), { product: "GIFT" });
      await disconnectRepository(db, "GIFT");
      expect(await marks()).toMatchObject(every);
      expect(await marks(gift)).toEqual(none);
    });

    it("can be connected to the second one under its new name after a rename", async () => {
      const renamed = { id: shop.id, name: "acme/books" };
      await send(db, all());
      await connect(db, "GIFT", renamed.name);
      await send(db, all(), { product: "GIFT", repository: renamed });
      expect(await marks(gift)).toMatchObject(every);
      expect(await marks()).toMatchObject(every);
    });
  });

  describe("Outdated (RULARK-026 v1)", () => {
    const all = () => ({ pullRequests: [implementsV1()], deployment: { id: 501, pullRequests: [12] }, tests: [passed(`${id} v1`)] });

    it("tells that a mark holds for an older version than the approved one, mark by mark", async () => {
      await send(db, all());
      await changeRule(db, id, { sentence: "Refunds take 2 days.", changeReason: "Faster" });
      expect((await marks()).merged?.outdated).toBe(false);
      await approvePending(db, id);
      const v1 = { version: 1, outdated: true, approvalWithdrawn: false };
      expect(await marks()).toMatchObject({ merged: v1, deployed: v1, tested: v1 });

      await send(db, { ...all(), pullRequests: [implementsV1(), merged(13, `Implements ${id} v2`)] });
      expect(await marks()).toMatchObject({ merged: { version: 2, url: pullRequest(13), outdated: false, approvalWithdrawn: false }, deployed: v1 });
    });
  });

  describe("who may send evidence (RULARK-027 v4)", () => {
    it.each([
      ["a repository that is not connected", { repository: mail }, 403],
      ["the branch of an open pull request", { ref: "refs/pull/12/merge" }, 403],
      ["another issuer", { issuer: "https://evil.example" }, 401],
      ["a token made for another service", { audience: "https://evil.example" }, 401],
      ["an expired token", { expires: "-1m" }, 401],
    ])("refuses %s and stores nothing", async (_who, run, status) => {
      const response = await post(db, await token(run), report({ pullRequests: [implementsV1()] }));
      expect(response.status).toBe(status);
      expect(await marks()).toEqual(none);
    });

    it("refuses a run that names a product its repository is not connected to, whoever connected it", async () => {
      await registerProduct(db, { name: "Mail", prefix: "MAIL" });
      await connect(db, "MAIL", mail.name);
      for (const run of [{ repository: mail, product: "SHOP" }, { product: "MAIL" }, { product: "NONE" }]) {
        const response = await post(db, await token(run), report({ pullRequests: [implementsV1()] }, run.product));
        expect([response.status, await response.text()]).toEqual([403, `${(run.repository ?? shop).name} is not connected to a product with the prefix ${run.product} in this Rulark. If the Settings page of ${run.product} shows it, disconnect it there and connect it again.`]);
      }
      expect(await marks()).toEqual(none);
    });

    it("keeps a repository connected through a rename, and refuses another one that takes its old name", async () => {
      await send(db, { pullRequests: [implementsV1()] });
      await send(db, { pullRequests: [implementsV1()] }, { repository: { id: shop.id, name: "acme/books" } });
      expect((await marks()).merged?.url).toBe("https://github.com/acme/books/pull/12");
      expect((await listProducts(db))[0]!.repository?.name).toBe("acme/books");
      expect((await post(db, await token({ repository: { id: "44", name: "acme/books" } }), report())).status).toBe(403);
    });

    it("refuses a token GitHub did not sign, and text that is no token", async () => {
      const { privateKey } = await generateKeyPair("RS256");
      for (const bearer of [await token({ signedBy: privateKey }), "nonsense", undefined]) {
        expect((await post(db, bearer, report({ pullRequests: [implementsV1()] }))).status).toBe(401);
      }
      expect(await marks()).toEqual(none);
    });

    it("says what is wrong with a report it cannot read", async () => {
      const response = await post(db, await token(), { pullRequests: [{ number: "12" }], deployment: null });
      expect(response.status).toBe(400);
      expect(await response.text()).toContain("pullRequests[0].number");
    });
  });

  describe("the marks a person and an agent read (RULARK-024 v1)", () => {
    const page = async (path: string) => (await createApp({ db, log: failOnLog }).fetch(new Request(`http://rulark.test${path}`))).text();
    // The text of each mark in the list or on the Rule page, with its link.
    const shown = (html: string) =>
      [...html.matchAll(/<p class="marks">(.*?)<\/p>/gs)].map(([, marksHtml]) =>
        [...marksHtml!.matchAll(/<a href="([^"]+)"[^>]*>(.*?)<\/a>/gs)].map(([, url, text]) => [[...text!.matchAll(/(?:^|>)([^<]*)/g)].map((m) => m[1]).join("").trim(), url]),
      );

    it("are separate, each linked to its proof, in the list, on the Rule page and over MCP (RULARK-025 v1)", async () => {
      await send(db, { pullRequests: [implementsV1()], tests: [passed(`${id} v1`)] }, { runId: 77 });
      const run = `https://github.com/${shop.name}/actions/runs/77`;
      const expected = [
        [`Merged v1: pull request for ${id} on GitHub`, pullRequest(12)],
        [`Tested v1: CI run for ${id} on GitHub`, run],
      ];
      const html = await page(`/rules/${id}`);
      const pane = html.indexOf('<section id="rule"');
      expect(shown(html.slice(0, pane))).toEqual([expected]);
      expect(shown(html.slice(pane))).toEqual([expected]);

      const client = await connectMcp({ db, log: failOnLog });
      const forAgents = { merged: { version: 1, url: pullRequest(12), outdated: false, approvalWithdrawn: false }, deployed: null, tested: { version: 1, url: run, outdated: false, approvalWithdrawn: false } };
      expect((await client.callTool({ name: "get_rule", arguments: { id } })).structuredContent).toMatchObject({ marks: forAgents });
      expect((await client.callTool({ name: "list_rules", arguments: { product: "SHOP" } })).structuredContent).toMatchObject({ rules: [{ id, marks: forAgents }] });
    });

    it("say Outdated in words, and show nothing for a Rule nobody built (RULARK-026 v1)", async () => {
      expect(shown(await page("/"))).toEqual([]);
      await send(db, { pullRequests: [implementsV1()] });
      await approveV2();
      expect(shown(await page("/"))[0]![0]![0]).toBe(`Merged v1, Outdated: pull request for ${id} on GitHub`);
    });
  });
});
