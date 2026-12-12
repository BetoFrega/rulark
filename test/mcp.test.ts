import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@modelcontextprotocol/client";
import pg from "pg";
import { createDb, type Db } from "../src/db/client";
import { describeError, type Log } from "../src/log";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { clientConfig } from "#test-env";
import { approvePending, withTestDb } from "./db";
import { connectMcp, failOnLog } from "./mcp-client";

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await withTestDb());
});
afterEach(async () => {
  await close();
});

function connect({ app = { db, log: failOnLog } }: { app?: { db: Db; log: Log } } = {}): Promise<Client> {
  return connectMcp(app);
}

function data(result: Awaited<ReturnType<Client["callTool"]>>) {
  return result.structuredContent as Record<string, unknown>;
}

describe("MCP", () => {
  it("offers no tool that approves a rule (fitness function)", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["change_rule", "create_rule", "get_rule", "list_areas", "list_rules", "withdraw_pending_change"]);
    for (const tool of tools) {
      expect(tool.name).not.toMatch(/approv/i);
      expect(Object.keys(tool.inputSchema.properties ?? {}).join(" ")).not.toMatch(/approv|status/i);
    }
  });

  it("creates a rule and reads it back", async () => {
    const client = await connect();
    const created = data(
      await client.callTool({
        name: "create_rule",
        arguments: {
          area: "Rules",
          sentence: "An approved rule version never changes.",
          examples: ["Given RULE-001 approved at v1, when someone edits it, then v1 stays the same."],
          reason: "Readers must be able to trust what was approved.",
        },
      }),
    );
    expect(created).toMatchObject({ id: expect.stringMatching(/^RULE-\d{3,}$/), status: "pending" });
    // Agents link every Rule they mention to its page in the web app of the Rulark they called.
    expect(created.url).toBe(`http://rulark.test/rules/${created.id}`);

    const read = data(await client.callTool({ name: "get_rule", arguments: { id: created.id } }));
    expect(read).toMatchObject({
      id: created.id,
      area: "Rules",
      url: created.url,
      status: "pending",
      approved: null,
      pending: { number: 1, sentence: "An approved rule version never changes." },
    });

    expect(data(await client.callTool({ name: "list_areas", arguments: {} }))).toEqual({ areas: ["Rules"] });
    expect(data(await client.callTool({ name: "list_rules", arguments: { area: "Rules" } }))).toEqual({
      rules: [{ id: created.id, area: "Rules", sentence: "An approved rule version never changes.", status: "pending", url: created.url }],
    });
  });

  it("changes an approved rule; readers keep the approved version and are told a pending one exists", async () => {
    const client = await connect();
    const { id } = data(await client.callTool({ name: "create_rule", arguments: { area: "Rules", sentence: "Old." } })) as { id: string };
    await approvePending(db, id, "Beto");

    const changed = data(await client.callTool({ name: "change_rule", arguments: { id, sentence: "New." } }));
    expect(changed).toMatchObject({ status: "pending", approved: { number: 1, sentence: "Old." }, pending: { number: 2, sentence: "New." } });

    const read = data(await client.callTool({ name: "get_rule", arguments: { id } }));
    expect(read).toMatchObject({ approved: { sentence: "Old." }, pending: { sentence: "New." } });
    expect(read.note).toBe(`v1 is approved and in effect. v2 is pending until a person approves it in the Rulark web app.`);

    const unknown = await client.callTool({ name: "change_rule", arguments: { id: "RULE-999", sentence: "X." } });
    expect(unknown.isError).toBe(true);
    expect(JSON.stringify(unknown.content)).toMatch(/RULE-999 does not exist/);
  });

  it("clears the reason with null and withdraws a pending change", async () => {
    const client = await connect();
    const { id } = data(await client.callTool({ name: "create_rule", arguments: { area: "Rules", sentence: "Old.", reason: "Why." } })) as { id: string };
    await approvePending(db, id, "Beto");

    const cleared = data(await client.callTool({ name: "change_rule", arguments: { id, reason: null } }));
    expect(cleared).toMatchObject({ approved: { reason: "Why." }, pending: { number: 2, reason: null } });

    const withdrawn = data(await client.callTool({ name: "withdraw_pending_change", arguments: { id } }));
    expect(withdrawn).toEqual({
      id,
      area: "Rules",
      url: `http://rulark.test/rules/${id}`,
      status: "approved",
      approved: expect.objectContaining({ number: 1, reason: "Why." }),
      pending: null,
    });

    const again = await client.callTool({ name: "withdraw_pending_change", arguments: { id } });
    expect(again.isError).toBe(true);
    expect(JSON.stringify(again.content)).toContain(`${id} has no pending change to withdraw.`);
  });

  it("returns the same Rule when create_rule is retried with the same idempotency key", async () => {
    const client = await connect();
    const args = { area: "Rules", sentence: "Retries create one Rule.", idempotencyKey: "retry-1" };
    const first = data(await client.callTool({ name: "create_rule", arguments: args }));
    expect(data(await client.callTool({ name: "create_rule", arguments: args }))).toEqual(first);

    const duplicate = await client.callTool({ name: "create_rule", arguments: { area: "Rules", sentence: "Retries create one Rule." } });
    expect(duplicate.isError).toBe(true);
    expect(JSON.stringify(duplicate.content)).toContain(`${first.id} in Area Rules already has this sentence`);
  });

  it("returns clear errors for blank input and unknown ids", async () => {
    const client = await connect();
    const blank = await client.callTool({ name: "create_rule", arguments: { area: "Rules", sentence: " " } });
    expect(blank.isError).toBe(true);
    expect(JSON.stringify(blank.content)).toMatch(/sentence must not be blank/);

    const unknown = await client.callTool({ name: "get_rule", arguments: { id: "RULE-999999" } });
    expect(unknown.isError).toBe(true);
    expect(JSON.stringify(unknown.content)).toMatch(/RULE-999999 does not exist/);
  });

  it("reports an unexpected fault to the caller as an error and logs it once (OBSERVABILITY.md §6)", async () => {
    const closed = new pg.Client(clientConfig());
    await closed.connect();
    await closed.end();
    const logs: { event: string; fields: Record<string, unknown> }[] = [];
    const client = await connect({ app: { db: createDb(closed), log: (event, fields) => logs.push({ event, fields }) } });

    const result = await client.callTool({ name: "create_rule", arguments: { area: "Rules", sentence: "Private wording." } });

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toMatch(/create_rule failed because of a server error/);
    expect(logs).toEqual([
      { event: "mcp.tool_failed", fields: { tool: "create_rule", ruleId: undefined, error: expect.objectContaining({ stack: expect.any(String) }) } },
    ]);
    expect(JSON.stringify(logs)).not.toMatch(/Private wording/);
  });

  it("keeps a failed query's parameters, which can be Rule text, out of the log (OBSERVABILITY.md §4)", () => {
    const error = new DrizzleQueryError("insert into rule_versions values ($1)", ["Private wording."], new Error("duplicate key"));
    expect(describeError(error)).toEqual({ message: "duplicate key", stack: expect.not.stringMatching(/Private wording/) });
  });
});
