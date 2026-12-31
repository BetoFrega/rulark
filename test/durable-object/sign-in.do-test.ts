import { env } from "cloudflare:workers";
import { applyD1Migrations } from "cloudflare:test";
import type { D1Database } from "@cloudflare/workers-types";
import { drizzle } from "drizzle-orm/d1";
import { afterEach, expect, test, vi } from "vitest";
import { AUTH_BASE_PATH, authDatabase, createAuth } from "../../src/auth";
import * as schema from "../../src/db/shared-sqlite-schema";

const { DB, MIGRATIONS } = env as unknown as { DB: D1Database; MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
const origin = "https://rulark.test";

afterEach(() => vi.unstubAllGlobals());

test("Better Auth signs a person in and registers an agent on D1", async () => {
  await applyD1Migrations(DB as never, MIGRATIONS);
  const db = drizzle(DB, { schema });
  vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new Request(input, init).url;
    if (url === "https://github.com/login/oauth/access_token") return Response.json({ access_token: "gho_test", token_type: "bearer", scope: "read:user,user:email" });
    if (url === "https://api.github.com/user") return Response.json({ id: 1, login: "Beto", name: "Beto", email: "beto@example.com", avatar_url: "" });
    if (url === "https://api.github.com/user/emails") return Response.json([{ email: "beto@example.com", primary: true, verified: true }]);
    throw new Error(`unexpected call ${url}`);
  });
  const config = { baseUrl: origin, secret: "test-secret-not-for-production-0123456789abcdef", github: { clientId: "id", clientSecret: "secret" }, allowedGithubIds: new Set(["1"]) };
  const auth = createAuth(authDatabase(db, "sqlite", schema), config, (event, context) => expect.fail(`${event} ${JSON.stringify(context)}`));
  const post = (path: string, body: object, headers: Record<string, string> = {}) =>
    auth.handler(new Request(`${origin}${AUTH_BASE_PATH}${path}`, { method: "POST", headers: { origin, "content-type": "application/json", ...headers }, body: JSON.stringify(body) }));
  const cookies = (response: Response) => response.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

  const started = await auth.api.signInSocial({ body: { provider: "github", callbackURL: "/" }, headers: new Headers({ origin }), asResponse: true });
  const state = new URL(((await started.json()) as { url: string }).url).searchParams.get("state")!;
  const back = await auth.handler(new Request(`${origin}${AUTH_BASE_PATH}/callback/github?${new URLSearchParams({ code: "c", state })}`, { headers: { cookie: cookies(started) } }));
  expect(back.headers.get("location")).toBe("/");
  const signedIn = await auth.api.getSession({ headers: new Headers({ cookie: cookies(back) }) });
  expect(signedIn?.user).toMatchObject({ githubId: "1", githubLogin: "Beto" });

  const registered = await post("/oauth2/register", { client_name: "Agent", redirect_uris: ["http://127.0.0.1:33418/callback"], token_endpoint_auth_method: "none" });
  expect(registered.status).toBe(201);
  const { client_id, redirect_uris } = (await registered.json()) as { client_id: string; redirect_uris: string[] };
  expect(redirect_uris).toEqual(["http://127.0.0.1:33418/callback"]);
  const read = await (await auth.$context).adapter.findOne<{ redirectUris: string[] }>({ model: "oauthClient", where: [{ field: "clientId", value: client_id }] });
  expect(read?.redirectUris).toEqual(redirect_uris);
});
