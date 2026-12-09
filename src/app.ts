import { Hono } from "hono";
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { Db } from "./db/client";
import { createMcpServer } from "./mcp/server";

export function createApp({ db }: { db: Db }): Hono {
  const mcp = createMcpHandler(() => createMcpServer(db));
  const app = new Hono();
  app.all("/mcp", (c) => mcp.fetch(c.req.raw));
  return app;
}
