import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { createApp } from "../src/app";
import type { Person } from "../src/core/reach";
import { reachOf } from "../src/core/spaces";
import type { Db } from "../src/db/client";
import type { Log } from "../src/log";
import { createMcpServer } from "../src/mcp/server";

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

export function connectMcp(app: { db: Db; log: Log }): Promise<Client> {
  return connect((request) => createApp(app).fetch(request));
}

// The agent of one person, without the sign-in that would tell who that is.
export function connectAs(db: Db, person: Person): Promise<Client> {
  return connect((request) => createMcpHandler(() => createMcpServer({ reachAs: (via) => reachOf(db, person, via), log: failOnLog, webOrigin: "http://rulark.test" })).fetch(request));
}

export async function connect(answer: (request: Request) => Response | Promise<Response>, url = "http://rulark.test/mcp"): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL(url), { fetch: async (input, init) => answer(new Request(input, init)) });
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(transport);
  return declare(client);
}
