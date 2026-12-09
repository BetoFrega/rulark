import { serve, type ServerType } from "@hono/node-server";
import pg from "pg";
import { createApp } from "../app";
import { createDb } from "../db/client";

// Slice 1 has no login, so the server only accepts connections from this machine.
export const HOST = "127.0.0.1";

export function start({ databaseUrl, port }: { databaseUrl: string; port: number }): { server: ServerType; stop: () => Promise<void> } {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  const server = serve({ fetch: createApp({ db: createDb(pool) }).fetch, hostname: HOST, port });
  return {
    server,
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())).then(() => pool.end()),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error("DATABASE_URL is not set");
  const port = Number(process.env.PORT ?? 8787);
  start({ databaseUrl, port });
  console.log(`Rulark listening on http://${HOST}:${port} (MCP at /mcp)`);
}
