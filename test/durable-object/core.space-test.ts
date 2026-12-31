import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import type { DurableObjectNamespace } from "@cloudflare/workers-types";
import { expect, test } from "vitest";
import { judge, loadCheckData } from "../../src/core/pr-check";
import { acceptEvidence, chooseChecks, connectRepository, findProduct, registerProduct } from "../../src/core/products";
import { getRule, listRules } from "../../src/core/rules";
import { saveStatusReport } from "../../src/core/status-report";
import { readableTexts, type SpaceDb, viewOf } from "../../src/core/texts";
import { openSpaceDatabase } from "../../src/db/space-sqlite";
import { answerQuestion, askQuestion, changeRule, createRule, moveRule, recordPullRequest, setPriority, setRefinement, takeDelta, withdrawApproval, withdrawPending } from "../core";
import { approvePending } from "../db";

const { SPACE } = env as unknown as { SPACE: DurableObjectNamespace };

test("the core registers a product and writes, approves, changes and lists a Rule", async () => {
  await runInDurableObject(SPACE.get(SPACE.idFromName("core")), async (_instance, state) => {
    const own = await openSpaceDatabase(state.storage);
    // As the object will: a transaction goes through its storage.
    Object.assign(own, { transaction: (work: (tx: unknown) => Promise<unknown>) => state.storage.transaction(() => work(own)) });
    const db = viewOf(own as unknown as SpaceDb, { texts: readableTexts, visible: undefined });
    await registerProduct(db, { name: "Shop", prefix: "SHOP" });
    await connectRepository(db, "SHOP", { repository: "acme/shop", by: "ana" });
    const rule = await createRule(db, { product: "SHOP", area: "Cart", sentence: "Paid once.", examples: ["a"], idempotencyKey: "k" });
    await approvePending(db, rule.id);
    await changeRule(db, rule.id, { sentence: "Paid once only.", changeReason: "Clearer." });
    const { id, approved, pending } = await getRule(db, rule.id);
    expect([id, approved?.sentence, pending?.sentence]).toEqual(["SHOP-001", "Paid once.", "Paid once only."]);

    await withdrawPending(db, id, { by: "ana", reason: "No." });
    await askQuestion(db, id, { by: "ana", version: 1, reason: "Once?" });
    const asked = (await getRule(db, id)).approved!.questions[0]!;
    await answerQuestion(db, id, { by: "ana", question: asked.id, answer: "Yes." });
    await setRefinement(db, id, true);
    await setRefinement(db, id, false);
    await setPriority(db, id, "high");

    // A pull request merged for v1 marks the Rule, and the latest report counts.
    await takeDelta(db, id, { by: "ana", version: 1 });
    await recordPullRequest(db, id, { version: 1, pullRequest: "https://github.com/acme/shop/pull/1" });
    await acceptEvidence(db as never, "SHOP", { githubId: 1, name: "acme/shop" });
    const source = { product: await findProduct(db, "SHOP"), repositoryId: 1, repository: "acme/shop", runId: 2 };
    await saveStatusReport(db, source, { pullRequests: [], deployment: null });
    await saveStatusReport(db, source, { pullRequests: [{ number: 1, mergedAt: "2026-01-01T00:00:00Z", description: "Implements SHOP-001 v1" }], deployment: { id: 1, pullRequests: [1] }, tests: [{ name: "SHOP-001 v1", passed: true }] });
    const marked = await getRule(db, id);
    expect([marked.marks.merged?.version, marked.marks.deployed?.version, marked.marks.tested?.version]).toEqual([1, 1, 1]);

    // A take that ended with the withdrawal of its approval still counts.
    const other = await createRule(db, { product: "SHOP", area: "Cart", sentence: "Refunded once.", examples: ["a"] });
    await approvePending(db, other.id);
    await takeDelta(db, other.id, { by: "ana", version: 1 });
    await recordPullRequest(db, other.id, { version: 1, pullRequest: "https://github.com/acme/shop/pull/2" });
    await withdrawApproval(db, other.id, { by: "ana", version: 1, reason: "Wrong." });
    await saveStatusReport(db, { ...source, runId: 3 }, { pullRequests: [{ number: 2, mergedAt: "2026-01-02T00:00:00Z", description: "" }], deployment: null });
    const withdrawn = await getRule(db, other.id);
    expect(withdrawn.takes[0]!.releasedAt).toEqual(withdrawn.pending!.approvalWithdrawals[0]!.withdrawnAt);
    expect(withdrawn.marks.merged).toMatchObject({ version: 1, approvalWithdrawn: true });
    const unbuilt = await createRule(db, { product: "SHOP", area: "Cart", sentence: "Kept once.", examples: ["a"] });
    await moveRule(db, unbuilt.id, "archive", { by: "ana", reason: "Old.", refuse: () => null });
    expect((await listRules(db, { product: "SHOP" })).map((r) => r.id)).toEqual([id, other.id]);

    // The check of a pull request reads the same records, with the product's choices.
    await chooseChecks(db as never, "SHOP", { checkPassesOlderVersions: false, checkFailsWithoutRule: true });
    const data = await loadCheckData(db as never, { githubId: 1, name: "acme/shop" });
    const judged = (description: string) => judge(data, { url: "https://github.com/acme/shop/pull/2", description }, "/rules/").summary;
    expect(judged("")).toContain("approval of this version was withdrawn");
    expect(judge(data, { url: "https://github.com/acme/shop/pull/3", description: "" }, "/rules/").conclusion).toBe("failure");
  });
});
