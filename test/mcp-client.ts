import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createApp } from "../src/app";
import type { Db } from "../src/db/client";
import type { Log } from "../src/log";

export const failOnLog: Log = (event, fields) => {
  throw new Error(`unexpected log ${event}: ${JSON.stringify(fields)}`);
};

// Each call goes to a brand-new app instance, so any state kept in memory between
// requests breaks the tests that use it (ADR 0002, portability fitness function).
// The tools that change something about a Rule, which each call has to declare a request for (RULARK-103).
export const declaring = ["create_rule", "change_rule", "withdraw_pending_change", "question_version", "answer_question", "set_priority", "set_refinement", "archive_rule", "unarchive_rule", "put_in_icebox", "take_out_of_icebox", "archive_rules", "take_delta", "record_pull_request", "release_delta"];

// Tests that do not care about the declaration get "asked".
export function declare(client: Client): Client {
  const call = client.callTool.bind(client);
  client.callTool = (params, options) =>
    call(declaring.includes(params.name) ? { ...params, arguments: { request: "asked", ...params.arguments } } : params, options);
  return client;
}

export async function connectMcp(app: { db: Db; log: Log }): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL("http://rulark.test/mcp"), {
    fetch: async (input, init) => createApp(app).fetch(new Request(input, init)),
  });
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(transport);
  return declare(client);
}
