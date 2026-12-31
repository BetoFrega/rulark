// Rulark on one's own machine, for one person and without sign-in, in Wrangler's local runtime (npm run local). It needs no Cloudflare
// account.
import { drizzle } from "drizzle-orm/d1";
import { createApp } from "../app";
import { d1Store, FIRST_SPACE } from "../d1-spaces";
import { spaces } from "../db/shared-sqlite-schema";
import { logToStderr } from "../log";
import { type SpaceEnv, SpaceObject, type SpaceSettings } from "../space-object";
import { onlyLocalHost } from "./local-host";

export class Space extends SpaceObject {
  protected settings(): SpaceSettings {
    return {};
  }
}

export default {
  // Also refuses every request if someone publishes this entry.
  fetch: (request: Request, env: SpaceEnv) =>
    onlyLocalHost(async (local) => {
      await drizzle(env.DB).insert(spaces).values({ id: FIRST_SPACE, name: "Rulark" }).onConflictDoNothing();
      return createApp({ ...d1Store(env), log: logToStderr }).fetch(local);
    })(request),
};
