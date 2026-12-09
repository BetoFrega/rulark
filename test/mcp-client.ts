import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createApp } from "../src/app";
import type { Db } from "../src/db/client";
import type { Log } from "../src/log";

export const failOnLog: Log = (event, fields) => {
  throw new Error(`unexpected log ${event}: ${JSON.stringify(fields)}`);
};

// Each call goes to a brand-new app instance, so any state kept in memory between
// requests breaks the tests that use it (ADR 0002, portability fitness function).
export async function connectMcp(app: { db: Db; log: Log }): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL("http://rulark.test/mcp"), {
    fetch: async (input, init) => createApp(app).fetch(new Request(input, init)),
  });
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(transport);
  return client;
}
