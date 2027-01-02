// Rulark on one's own machine, for one person, in Wrangler's local runtime (npm run local). It needs no account on any service: the
// person signs in with the link that the terminal shows (src/link-sign-in.ts).
import { createApp } from "../app";
import { d1Store } from "../d1-spaces";
import { LOCAL_ACCOUNT } from "../link-sign-in";
import { logToStderr } from "../log";
import { firstAskOf } from "../web/first-ask";
import { fontResponse } from "../web/font-response";
import d1Worker, { type D1Env } from "./d1-worker";
import { FRONT_HEADER, NOT_LOCAL } from "./local-host";
import { limitByPerson } from "./person-limit";

export { PersonLimit, Space } from "./d1-worker";

// FRONT_TOKEN: what src/entry/node-local-front.ts signs the requests with.
export type LocalEnv = D1Env & { FRONT_TOKEN?: string };

export default {
  scheduled: d1Worker.scheduled,
  async fetch(request: Request, env: LocalEnv): Promise<Response> {
    // Also refuses every request if someone publishes this entry (RULARK-303).
    if (!env.FRONT_TOKEN || request.headers.get(FRONT_HEADER) !== env.FRONT_TOKEN) return new Response(NOT_LOCAL, { status: 403 });
    const { origin, pathname } = new URL(request.url);
    const font = fontResponse(pathname);
    if (font) return font;
    const signIn = { baseUrl: origin, secret: env.BETTER_AUTH_SECRET, allowedGithubIds: new Set([LOCAL_ACCOUNT.githubId]) };
    return createApp({ ...d1Store(env, firstAskOf(request)), log: logToStderr, signIn, limitPerson: limitByPerson(env.PERSON_LIMIT) }).fetch(request);
  },
};
