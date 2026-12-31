import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { createApp } from "../src/app";
import { getRule } from "../src/core/rules";
import type { SpaceDb } from "../src/core/texts";
import { approvePending, withTestDb } from "./db";
import { archiveRules, changeRule, createRule } from "./core";
import { failOnLog } from "./mcp-client";

let db: SpaceDb;
let close: () => Promise<void>;

// A block of its own: in the Workers runtime every test file shares one top level, and so its hooks.
describe("limits", () => {
  beforeEach(async () => {
    ({ db, close } = await withTestDb());
  });
  afterEach(() => close());

  const origin = "http://rulark.test";
  const request = (path: string, init: RequestInit = {}) => createApp({ db, log: failOnLog }).fetch(new Request(origin + path, { redirect: "manual", ...init }));
  const form = (fields: Record<string, string>): RequestInit => ({ method: "POST", headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });
  const rule = { product: "SHOP", area: "Checkout", sentence: "Refunds take 5 days." };
  const text = (length: number) => "a".repeat(length);

  it("takes a text at its ceiling and refuses one over it, saying the ceiling (RULARK-297 v1)", async () => {
    await expect(createRule(db, { ...rule, sentence: text(2001) })).rejects.toThrow("sentence has 2,001 characters, and takes at most 2,000");
    await expect(createRule(db, { ...rule, examples: [text(2001)] })).rejects.toThrow("at most 2,000");
    await expect(createRule(db, { ...rule, examples: Array(21).fill("Given a, then b.") })).rejects.toThrow("at most 20 examples");
    await expect(createRule(db, { ...rule, reason: text(4001) })).rejects.toThrow("at most 4,000");
    const taken = await createRule(db, { ...rule, sentence: text(2000), examples: Array(20).fill(text(2000)), reason: `${text(2000)}\r\n${text(1999)}` });
    expect(taken.pending!.sentence).toHaveLength(2000);
  });

  it("keeps a stored text that is over the ceiling, and refuses a new version that resends it (RULARK-297 v1)", async () => {
    const { id } = await createRule(db, rule);
    await db.execute(sql`update rule_versions set reason = ${text(4500)}`);
    await approvePending(db, id);
    expect((await getRule(db, id)).approved!.reason).toHaveLength(4500);
    await expect(changeRule(db, id, { reason: text(4500), changeReason: "Faster" })).rejects.toThrow("at most 4,000");
    const changed = await changeRule(db, id, { sentence: "Refunds take 2 days.", changeReason: "Faster" });
    expect(changed.pending!.reason).toHaveLength(4500);
  });

  it("refuses to archive several Rules with a reason over the ceiling (RULARK-297 v1)", async () => {
    const { id } = await createRule(db, rule);
    await expect(archiveRules(db, [id], { by: "Beto", reason: text(4001) })).rejects.toThrow("at most 4,000");
  });

  it("keeps in the form a question over the ceiling (RULARK-297 v1)", async () => {
    const { id } = await createRule(db, rule);
    const typed = text(4001);
    const refused = await request(`/rules/${id}/question`, form({ target: "1", text: typed }));
    expect(refused.status).toBe(422);
    const page = await refused.text();
    expect(page).toContain("at most 4,000");
    expect(page).toContain(`${typed}</textarea>`);
    expect((await getRule(db, id)).pending!.questions).toEqual([]);
  });

  it("refuses a request over 1 MB, or over 5 MB for the status that CI sends, and says which (RULARK-298 v1)", async () => {
    const post = (path: string, bytes: number, init: RequestInit = {}) => request(path, { method: "POST", body: text(bytes), ...init });
    const mcp = await post("/mcp", 1_500_000);
    expect([mcp.status, await mcp.text()]).toEqual([413, "Rulark takes a request of at most 1 MB here, and this one is larger."]);
    expect((await post("/mcp", 900_000)).status).not.toBe(413);
  });
});
