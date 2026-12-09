import { Hono } from "hono";
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { Db } from "./db/client";
import type { Log } from "./log";
import { createMcpServer } from "./mcp/server";
import { createWebApp, notFoundPage } from "./web/routes";

export function createApp({ db, log }: { db: Db; log: Log }): Hono {
  const mcp = createMcpHandler(() => createMcpServer({ db, log }));
  const app = new Hono();
  app.all("/mcp", (c) => mcp.fetch(c.req.raw));
  app.route("/", createWebApp({ db, log }));
  app.notFound(notFoundPage);
  return app;
}
