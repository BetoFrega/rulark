import pg from "pg";
import { createApp } from "../app";
import { createDb } from "../db/client";

export interface Env {
  HYPERDRIVE: { connectionString: string };
}

export default {
  async fetch(request: Request, env: Env, ctx: { waitUntil(promise: Promise<unknown>): void }): Promise<Response> {
    const client = new pg.Client({ connectionString: env.HYPERDRIVE.connectionString });
    await client.connect();
    const response = await createApp({ db: createDb(client) }).fetch(request);
    ctx.waitUntil(client.end());
    return response;
  },
};
