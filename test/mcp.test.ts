import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createApp } from "../src/app";
import type { Db } from "../src/db/client";
import { withTestDb } from "./db";

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await withTestDb());
});
afterEach(async () => {
  await close();
});

// Each call goes to a brand-new app instance, so any state kept in memory between
// requests breaks these tests (ADR 0002, portability fitness function).
async function connect(): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL("http://rulark.test/mcp"), {
    fetch: async (input, init) => createApp({ db }).fetch(new Request(input, init)),
  });
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(transport);
  return client;
}

function data(result: Awaited<ReturnType<Client["callTool"]>>) {
  return result.structuredContent as Record<string, unknown>;
}

describe("MCP", () => {
  it("offers no tool that approves a rule (fitness function)", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(["create_rule", "get_rule", "list_areas", "list_rules"]);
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

    const read = data(await client.callTool({ name: "get_rule", arguments: { id: created.id } }));
    expect(read).toMatchObject({
      id: created.id,
      area: "Rules",
      status: "pending",
      approved: null,
      pending: { number: 1, sentence: "An approved rule version never changes." },
    });

    expect(data(await client.callTool({ name: "list_areas", arguments: {} }))).toEqual({ areas: ["Rules"] });
    expect(data(await client.callTool({ name: "list_rules", arguments: { area: "Rules" } }))).toEqual({
      rules: [{ id: created.id, area: "Rules", sentence: "An approved rule version never changes.", status: "pending" }],
    });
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
});
