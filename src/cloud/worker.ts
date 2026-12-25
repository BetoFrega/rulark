// The Worker of Rulark Cloud: the Worker of a hosted Rulark, plus what only Rulark Cloud has (ADR 0008).
import { mcpResource } from "../auth";
import hosted, { atRequestedUrl, type Env, signInConfig } from "../entry/worker";
import { homeResponse } from "./home-page";

export default {
  async fetch(request: Request, env: Env, ctx: { waitUntil(promise: Promise<unknown>): void }): Promise<Response> {
    const signIn = atRequestedUrl(request, signInConfig(env), env.FORMER_URL);
    // A page asked for at the former URL goes on to the hosted Worker, which redirects it.
    const home = signIn instanceof Response ? undefined : homeResponse(request, mcpResource(signIn));
    return home ?? hosted.fetch(request, env, ctx);
  },
};
