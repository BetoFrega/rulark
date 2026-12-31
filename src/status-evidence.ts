import { Hono } from "hono";
import { createRemoteJWKSet, errors, type JWTVerifyGetKey, jwtVerify } from "jose";
import { z } from "zod";
import { SpaceFrozen } from "./core/frozen";
import { acceptEvidence, InvalidProduct } from "./core/products";
import { SpaceBlocked } from "./core/no-space";
import { saveStatusReport } from "./core/status-report";
import { spaceOfPrefix } from "./core/spaces";
import type { Db } from "./db/client";

export const STATUS_EVIDENCE_PATH = "/status-evidence";

const ISSUER = "https://token.actions.githubusercontent.com";
export const githubActionsKeys = () => createRemoteJWKSet(new URL(`${ISSUER}/.well-known/jwks`));

const claimsShape = z.object({ repository_id: z.string(), repository: z.string(), ref: z.string(), run_id: z.coerce.number() });

const id = z.number().int().positive();
const reportShape = z.object({
  // The prefix of the product that the workflow sends to.
  product: z.string(),
  pullRequests: z.array(z.object({ number: id, mergedAt: z.iso.datetime(), description: z.string() })),
  deployment: z.object({ id, pullRequests: z.array(id) }).nullable(),
  tests: z.array(z.object({ name: z.string(), passed: z.boolean() })).optional(),
});

// Receives what the CI of the repository connected to a product knows about its Rules. The run proves which repository it
// is with its GitHub Actions token, made for this Rulark (ADR 0004). keys: the ones that sign those tokens.
export function createStatusEvidenceApp({ db, audience, keys }: { db: Db; audience: string; keys: JWTVerifyGetKey }): Hono {
  return new Hono().post(STATUS_EVIDENCE_PATH, async (c) => {
    const token = /^Bearer (\S+)$/i.exec(c.req.header("authorization") ?? "")?.[1];
    const claims = token && (await verify(token, audience, keys));
    if (!claims) return c.text("Send a GitHub Actions OIDC token made for this Rulark.", 401);
    if (claims.ref !== "refs/heads/main") return c.text(`Rulark takes evidence from the main branch only, not from ${claims.ref}.`, 403);

    const report = reportShape.safeParse(await c.req.json().catch(() => undefined));
    if (!report.success) return c.text(`This is not a status report: ${z.prettifyError(report.error)}`, 400);
    const repositoryId = Number(claims.repository_id);
    const space = await spaceOfPrefix(db, report.data.product);
    let ignored;
    try {
      ignored = await space?.run(async (tx) => {
        const product = await acceptEvidence(tx, report.data.product, { githubId: repositoryId, name: claims.repository });
        // Only a connected repository learns that the space is blocked, and its name.
        if (product && space.blocked) throw space.blocked;
        return product && saveStatusReport(tx, { product, repositoryId, repository: claims.repository, runId: claims.run_id }, report.data);
      });
    } catch (error) {
      if (error instanceof InvalidProduct && error.field === "repository") return c.text(error.message, 403);
      if (error instanceof SpaceBlocked) return c.text(error.message, 403);
      if (error instanceof SpaceFrozen) return c.text(error.message, 409);
      throw error;
    }
    if (!ignored) {
      // The connection holds GitHub's id, while the page of the product shows a name. So the page can show this name when
      // the id is of a deleted repository.
      return c.text(`${claims.repository} is not connected to a product with the prefix ${report.data.product} in this Rulark. If the Settings page of ${report.data.product} shows it, disconnect it there and connect it again.`, 403);
    }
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
