import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { createApp } from "../src/app";
import { connectRepository } from "../src/core/products";
import type { StatusReport } from "../src/core/status-report";
import type { SpaceDb } from "../src/core/texts";
import type { Db } from "../src/db/client";
import { failOnLog } from "./mcp-client";

const RULARK = "https://rulark.test";
const github = await generateKeyPair("RS256");
const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(github.publicKey)), alg: "RS256" }] });

// The repository a run speaks for unless a test says otherwise, and a second one.
export const shop = { id: "42", name: "acme/shop" };
export const mail = { id: "43", name: "acme/mail" };

export const connect = (db: SpaceDb, prefix = "SHOP", repository = shop.name) => connectRepository(db, prefix, { repository, by: "Beto" });

export const signIn = {
  baseUrl: RULARK,
  secret: "test-secret-not-for-production-0123456789abcdef",
  github: { clientId: "test-github-client-id", clientSecret: "test-github-client-secret" },
  allowedGithubIds: new Set(["1"]),
};

export interface Run {
  repository?: { id: string; name: string };
  // The prefix of the product that the workflow names.
  product?: string;
  runId?: number;
  ref?: string;
  issuer?: string;
  audience?: string;
  expires?: string;
  signedBy?: CryptoKey;
}

// The token GitHub gives a GitHub Actions run, by default one on main of acme/shop.
export function token({ repository = shop, runId = 1, ref = "refs/heads/main", issuer = "https://token.actions.githubusercontent.com", audience = RULARK, expires = "5m", signedBy = github.privateKey }: Run = {}) {
  return new SignJWT({ repository_id: repository.id, repository: repository.name, ref, run_id: String(runId) })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(issuer)
    .setAudience(audience)
    .setExpirationTime(expires)
    .sign(signedBy);
}

// What the CI knows; a test names only what matters to it.
export const report = (known: Partial<StatusReport> = {}, product = "SHOP"): StatusReport & { product: string } => ({ product, pullRequests: [], deployment: null, ...known });

export const merged = (number: number, description: string, mergedAt = "2026-12-20T10:00:00Z") => ({ number, description, mergedAt });

export async function post(db: Db, bearer: string | undefined, body: unknown): Promise<Response> {
  // As at a former URL: the token is for the URL called, not the one the links open.
  const app = createApp({ db, log: failOnLog, signIn, githubActionsKeys: keys, webOrigin: "https://new.test" });
  return app.fetch(
    new Request(`${RULARK}/status-evidence`, { method: "POST", headers: { "content-type": "application/json", ...(bearer && { authorization: `Bearer ${bearer}` }) }, body: JSON.stringify(body) }),
  );
}

// A CI run sends what it knows and gets back the Implements lines Rulark ignored.
export async function send(db: Db, known: Partial<StatusReport>, run: Run = {}): Promise<string[]> {
  const response = await post(db, await token(run), report(known, run.product));
  if (response.status !== 200) throw new Error(`refused with ${response.status}: ${await response.text()}`);
  return ((await response.json()) as { ignored: string[] }).ignored;
}
