import { Hono } from "hono";
import { createRemoteJWKSet, errors, type JWTVerifyGetKey, jwtVerify } from "jose";
import { z } from "zod";
import { saveStatusReport } from "./core/status-report";
import type { Db } from "./db/client";

export const STATUS_EVIDENCE_PATH = "/status-evidence";

const ISSUER = "https://token.actions.githubusercontent.com";
export const githubActionsKeys = () => createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks`));

export interface ConnectedRepositories {
  // GitHub's numeric repository ids: after a rename, someone else can take the old name.
  ids: Set<string>;
  // The keys that sign the tokens of GitHub Actions runs.
  keys: JWTVerifyGetKey;
}

const claimsShape = z.object({ repository_id: z.string(), repository: z.string(), ref: z.string(), run_id: z.coerce.number() });

const id = z.number().int().positive();
const reportShape = z.object({
  pullRequests: z.array(z.object({ number: id, mergedAt: z.iso.datetime(), description: z.string() })),
  deployment: z.object({ id, pullRequests: z.array(id) }).nullable(),
  tests: z.array(z.object({ name: z.string(), passed: z.boolean() })).optional(),
});

// Receives what the CI of each connected repository knows about its Rules. The run proves who it is with its GitHub
// Actions token, made for this Rulark (ADR 0004).
export function createStatusEvidenceApp({ db, audience, connected }: { db: Db; audience: string; connected: ConnectedRepositories }): Hono {
  return new Hono().post(STATUS_EVIDENCE_PATH, async (c) => {
    const token = /^Bearer (\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1];
    const claims = token && (await verify(token, audience, connected.keys));
    if (!claims) return c.text("Send a GitHub Actions OIDC token made for this Rulark.", 401);
    if (!connected.ids.has(claims.repository_id)) return c.text(`${claims.repository} is not connected to this Rulark.`, 403);
    if (claims.ref !== "refs/heads/main") return c.text(`Rulark takes evidence from the main branch only, not from ${claims.ref}.`, 403);

    const report = reportShape.safeParse(await c.req.json().catch(() => undefined));
    if (!report.success) return c.text(`This is not a status report: ${z.prettifyError(report.error)}`, 400);
    const ignored = await saveStatusReport(db, { repositoryId: Number(claims.repository_id), repository: claims.repository, runId: claims.run_id }, report.data);
    return c.json({ ignored });
  });
}

async function verify(token: string, audience: string, keys: JWTVerifyGetKey) {
  try {
    const { payload } = await jwtVerify(token, keys, { issuer: ISSUER, audience, algorithms: ["RS256"], requiredClaims: ["exp"] });
    return claimsShape.parse(payload);
  } catch (error) {
    // Not the token's fault: GitHub's keys could not be read.
    if (!(error instanceof errors.JOSEError) || error instanceof errors.JWKSTimeout || error.code === "ERR_JOSE_GENERIC") throw error;
    return undefined;
  }
}
