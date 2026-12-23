import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, expect, it } from "vitest";

// Runs scripts/send-status.ts as the CI does, in a git repository, against a server that answers as GitHub and as Rulark.
let folder: string;
let shas: string[];
let received: { authorization?: string; body?: unknown };
let server: ReturnType<typeof createServer>;
let origin: string;
let rularkStatus: number;

const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", ...args], { cwd: folder, encoding: "utf8" }).trim();

async function text(request: IncomingMessage) {
  let body = "";
  for await (const chunk of request) body += String(chunk);
  return body;
}

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), "send-status-"));
  git("init", "-q");
  shas = [1, 2, 3].map((n) => {
    git("commit", "-q", "--allow-empty", "-m", String(n));
    return git("rev-parse", "HEAD");
  });
  received = {};
  rularkStatus = 200;
  const pull = (number: number, merged_at: string | null) => ({ number, merged_at, merge_commit_sha: shas[number - 1], body: number === 1 ? "Implements RULE-001 v1" : null });
  const answers: Record<string, unknown> = {
    "/repos/acme/shop/pulls?state=closed&base=main&per_page=100&page=1": [pull(3, "2026-12-03T00:00:00Z"), pull(2, null), pull(1, "2026-12-01T00:00:00Z")],
    "/repos/acme/shop/deployments?environment=production&per_page=100&page=1": [
      { id: 9, sha: shas[2] },
      { id: 8, sha: shas[1] },
    ],
    // The latest deployment failed.
    "/repos/acme/shop/deployments/9/statuses?&per_page=100&page=1": [{ state: "failure" }, { state: "in_progress" }],
    "/repos/acme/shop/deployments/8/statuses?&per_page=100&page=1": [{ state: "inactive" }, { state: "success" }],
  };
  server = createServer(async (request, response) => {
    if (request.url === "/status-evidence") {
      received = { authorization: request.headers.authorization, body: JSON.parse(await text(request)) };
      response.statusCode = rularkStatus;
      return response.end(JSON.stringify({ ignored: ["Pull request #3: RULE-009 does not exist."] }));
    }
    if (request.url === `/token?v=1&audience=${encodeURIComponent(origin)}`) return response.end(JSON.stringify({ value: "oidc" }));
    const answer = answers[request.url!];
    response.statusCode = answer ? 200 : 404;
    response.end(JSON.stringify(answer ?? {}));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => {
  server.close();
  rmSync(folder, { recursive: true });
});

const run = (...args: string[]) =>
  promisify(execFile)(process.execPath, [resolve("scripts/send-status.ts"), ...args], {
    cwd: folder,
    env: { PATH: process.env.PATH, GITHUB_API_URL: origin, GITHUB_REPOSITORY: "acme/shop", GITHUB_TOKEN: "gh", RULARK_URL: origin, ACTIONS_ID_TOKEN_REQUEST_URL: `${origin}/token?v=1`, ACTIONS_ID_TOKEN_REQUEST_TOKEN: "ask" },
  });

const testFile = (status: string, ...tests: [fullName: string, status: string][]) => ({ status, assertionResults: tests.map(([fullName, s]) => ({ fullName, status: s })) });

function writeReport(...testResults: ReturnType<typeof testFile>[]) {
  writeFileSync(join(folder, "results.json"), JSON.stringify({ testResults }));
}

const tests = () => (received.body as { tests?: unknown }).tests;

it("sends the merged pull requests, those in the latest successful deployment, and the tests that name a Rule", async () => {
  writeReport(testFile("failed", ["refunds (RULE-001 v1)", "passed"], ["RULE-002 v1", "failed"], ["RULE-003 v1", "skipped"], ["no Rule", "passed"]));
  const { stdout } = await run("results.json");
  expect(received).toEqual({
    authorization: "Bearer oidc",
    body: {
      pullRequests: [
        { number: 3, mergedAt: "2026-12-03T00:00:00Z", description: "" },
        { number: 1, mergedAt: "2026-12-01T00:00:00Z", description: "Implements RULE-001 v1" },
      ],
      deployment: { id: 8, pullRequests: [1] },
      tests: [
        { name: "refunds (RULE-001 v1)", passed: true },
        { name: "RULE-002 v1", passed: false },
        { name: "RULE-003 v1", passed: false },
      ],
    },
  });
  expect(stdout).toContain("::warning::Implements line ignored. Pull request #3: RULE-009 does not exist.");
});

it("counts no test as passed when a test file did not load or the tests did not run, and sends none from a job that does not test", async () => {
  writeReport(testFile("passed", ["RULE-001 v1", "passed"]), testFile("failed"));
  await run("results.json");
  expect(tests()).toEqual([{ name: "RULE-001 v1", passed: false }]);
  await run("missing.json");
  expect(tests()).toEqual([]);
  await run();
  expect(tests()).toBeUndefined();
});

it("fails with Rulark's answer when Rulark refuses the evidence", async () => {
  rularkStatus = 403;
  await expect(run()).rejects.toThrow("Rulark answered 403");
});
