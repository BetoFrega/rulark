import { serve, type ServerType } from "@hono/node-server";
import pg from "pg";
import { createApp } from "../app";
import { createDb } from "../db/client";
import { logToStderr } from "../log";
import { HOST, onlyLocalHost } from "./local-host";

export function start({ databaseUrl, port }: { databaseUrl: string; port: number }): { server: ServerType; stop: () => Promise<void> } {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  const app = createApp({ db: createDb(pool), log: logToStderr });
  const server = serve({ fetch: onlyLocalHost(app.fetch), hostname: HOST, port });
  return {
    server,
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())).then(() => pool.end()),
  };
}
