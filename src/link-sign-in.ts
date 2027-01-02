// Signs in the one person of a Rulark on their own machine, with a link that it shows in the terminal when it starts (RULARK-302,
// RULARK-305). scripts/local.ts makes the link and stores its hash, which this consumes. No other Rulark has such a row, nor a page
// that calls this.
import { createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";
import { linkRow } from "./core/local-link";

// The person has no GitHub account. What they do is recorded under this login.
export const LOCAL_ACCOUNT = { githubId: "local", githubLogin: "local user" };

export const linkSignIn = () => ({
  id: "link-sign-in",
  endpoints: {
    // No route serves it: only src/web/sign-in.tsx calls it.
    signInWithLink: createAuthEndpoint.serverOnly({ method: "POST", body: z.object({ token: z.string() }) }, async (c) => {
      const { internalAdapter, adapter } = c.context;
      if (!(await internalAdapter.consumeVerificationValue(await linkRow(c.body.token)))) return { signedIn: false };
      const found = await adapter.findOne<{ id: string }>({ model: "user", where: [{ field: "githubId", value: LOCAL_ACCOUNT.githubId }] });
      const user = found ? (await internalAdapter.findUserById(found.id))! : await internalAdapter.createUser({ name: LOCAL_ACCOUNT.githubLogin, email: "local@localhost", emailVerified: false, ...LOCAL_ACCOUNT }, { method: "link" });
      await setSessionCookie(c, { session: await internalAdapter.createSession(user.id, false), user });
      return { signedIn: true };
    }),
  },
});
