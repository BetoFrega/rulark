import { serve, type ServerType } from "@hono/node-server";
import pg from "pg";
import { createApp } from "../app";
import { createDb } from "../db/client";
import { logToStderr } from "../log";

// Slice 1 has no login, so the server only accepts connections from this machine.
export const HOST = "127.0.0.1";

export function start({ databaseUrl, port }: { databaseUrl: string; port: number }): { server: ServerType; stop: () => Promise<void> } {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  const server = serve({ fetch: createApp({ db: createDb(pool), log: logToStderr }).fetch, hostname: HOST, port });
  return {
    server,
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())).then(() => pool.end()),
  };
}
