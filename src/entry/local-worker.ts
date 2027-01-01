// Rulark on one's own machine, for one person, in Wrangler's local runtime (npm run local). It needs no account on any service: the
// person signs in with the link that the terminal shows (src/link-sign-in.ts).
import { createApp } from "../app";
import { d1Store } from "../d1-spaces";
import { LOCAL_ACCOUNT } from "../link-sign-in";
import { logToStderr } from "../log";
import { firstAskOf } from "../web/first-ask";
import { fontResponse } from "../web/font-response";
import type { D1Env } from "./d1-worker";
import { onlyLocalHost } from "./local-host";

export { Space } from "./d1-worker";

export default {
  // Also refuses every request if someone publishes this entry (RULARK-303). A site that points its own host name here can still get
  // past it with a header that Wrangler turns into the address. It has no session, so it reaches no Rule.
  fetch: (request: Request, env: D1Env) =>
    onlyLocalHost((local) => {
      const { origin, pathname } = new URL(local.url);
      const font = fontResponse(pathname);
      if (font) return font;
      const signIn = { baseUrl: origin, secret: env.BETTER_AUTH_SECRET, allowedGithubIds: new Set([LOCAL_ACCOUNT.githubId]) };
      return createApp({ ...d1Store(env, firstAskOf(local)), log: logToStderr, signIn }).fetch(local);
    })(request),
};
