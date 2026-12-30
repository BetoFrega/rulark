// What the waitlist asks GitHub about an account. It is not a sign-in: Better Auth never sees these tokens, so joining
// gives no session (CLOUD-019). The callback is under the one of sign-in, as GitHub requires of a redirect_uri.
import { z } from "zod";
import type { SignInConfig } from "../auth";
import type { Account } from "./waitlist";

export const WAITLIST_CALLBACK = "/api/auth/callback/github/waitlist";

export function authorizeUrl(signIn: SignInConfig, state: string): string {
  const query = new URLSearchParams({ client_id: signIn.github.clientId, redirect_uri: signIn.baseUrl + WAITLIST_CALLBACK, scope: "read:user user:email", state });
  return `https://github.com/login/oauth/authorize?${query}`;
}

// GitHub refuses a code with status 200 and a short error name.
const tokenAnswer = z.union([z.object({ access_token: z.string() }), z.object({ error: z.string() })]);
const userAnswer = z.object({ id: z.number(), login: z.string(), created_at: z.iso.datetime(), public_repos: z.number() });
const emailsAnswer = z.array(z.object({ email: z.string(), primary: z.boolean(), verified: z.boolean() }));

async function read(url: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(url, { ...init, headers: { accept: "application/json", "user-agent": "Rulark", ...init.headers } });
  if (!response.ok) throw new Error(`GitHub answered ${response.status} at ${new URL(url).pathname}`);
  return response.json();
}

export async function accountFor(signIn: SignInConfig, code: string): Promise<Account> {
  const answer = tokenAnswer.parse(
    await read("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ client_id: signIn.github.clientId, client_secret: signIn.github.clientSecret, code, redirect_uri: signIn.baseUrl + WAITLIST_CALLBACK }),
    }),
  );
  if ("error" in answer) throw new Error(`GitHub refused the code: ${answer.error}`);
  const headers = { authorization: `Bearer ${answer.access_token}` };
  const user = userAnswer.parse(await read("https://api.github.com/user", { headers }));
  const addresses = emailsAnswer.parse(await read("https://api.github.com/user/emails", { headers }));
  return {
    githubId: String(user.id),
    githubLogin: user.login,
    githubEmail: addresses.find((a) => a.primary && a.verified)?.email ?? null,
    createdAt: new Date(user.created_at),
    publicRepositories: user.public_repos,
  };
}
