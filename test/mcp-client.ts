import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { createApp } from "../src/app";
import { type Person, reachOf } from "../src/core/spaces";
import type { Db } from "../src/db/client";
import type { Log } from "../src/log";
import { createMcpServer } from "../src/mcp/server";

export const failOnLog: Log = (event, fields) => {
  throw new Error(`unexpected log ${event}: ${JSON.stringify(fields)}`);
};

// Each call goes to a brand-new app instance, so any state kept in memory between
// requests breaks the tests that use it (ADR 0002, portability fitness function).
export function connectMcp(app: { db: Db; log: Log }): Promise<Client> {
  return connect((request) => createApp(app).fetch(request));
}

// The agent of one person, without the sign-in that would tell who that is.
export function connectAs(db: Db, person: Person): Promise<Client> {
  return connect((request) => createMcpHandler(() => createMcpServer({ reach: reachOf(db, person), log: failOnLog, webOrigin: "http://rulark.test" })).fetch(request));
}

async function connect(answer: (request: Request) => Response | Promise<Response>): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL("http://rulark.test/mcp"), { fetch: async (input, init) => answer(new Request(input, init)) });
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(transport);
  return client;
}
