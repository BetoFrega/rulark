// Sends Rulark the evidence for the marks of its Rules (ADR 0004). A GitHub Actions job on main runs it with plain Node:
// no dependency, so nothing installed can read the job's token.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

interface PullRequest {
  number: number;
  merged_at: string | null;
  merge_commit_sha: string;
  body: string | null;
}

interface VitestReport {
  testResults: { status: string; assertionResults: { fullName: string; status: string }[] }[];
}

// The outcome of each test that names a version of a Rule, as in SHOP-005 v1. A test file that did not load could name any of them, so then none passed.
export function namedTests({ testResults }: VitestReport): { name: string; passed: boolean }[] {
  const allLoaded = testResults.every((file) => file.status === "passed" || file.assertionResults.length > 0);
  return testResults
    .flatMap((file) => file.assertionResults)
    .filter((test) => /\b[A-Z]{2,10}-\d+ v\d/i.test(test.fullName))
    .map((test) => ({ name: test.fullName, passed: allLoaded && test.status === "passed" }));
}

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

async function read<T>(url: string, token: string): Promise<T> {
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(`${url.split("?")[0]} answered ${response.status}: ${await response.text()}`);
  return (await response.json()) as T;
}

const github = <T>(path: string) => read<T>(`${setting("GITHUB_API_URL")}/repos/${setting("GITHUB_REPOSITORY")}/${path}`, setting("GITHUB_TOKEN"));

async function* pages<T>(path: string): AsyncGenerator<T> {
  for (let page = 1; ; page++) {
    const items = await github<T[]>(`${path}&per_page=100&page=${page}`);
    yield* items;
    if (items.length < 100) return;
  }
}

async function latestDeployment(): Promise<{ id: number; sha: string } | undefined> {
  for await (const deployment of pages<{ id: number; sha: string }>("deployments?environment=production")) {
    for await (const { state } of pages<{ state: string }>(`deployments/${deployment.id}/statuses?`)) {
      if (state === "success") return deployment;
    }
  }
  return undefined;
}

// testReport: the path of Vitest's JSON report, or undefined in a job that does not test. The report is missing when
// the CI stopped before the tests: no test passed then.
async function main(testReport: string | undefined) {
  const merged: (PullRequest & { merged_at: string })[] = [];
  for await (const pr of pages<PullRequest>("pulls?state=closed&base=main")) if (pr.merged_at) merged.push({ ...pr, merged_at: pr.merged_at });

  const deployment = await latestDeployment();
  const deployedCommits = new Set(deployment && execFileSync("git", ["rev-list", deployment.sha], { encoding: "utf8", maxBuffer: 2 ** 30 }).split("\n"));

  const rulark = setting("RULARK_URL");
  const { value: token } = await read<{ value: string }>(`${setting("ACTIONS_ID_TOKEN_REQUEST_URL")}&audience=${encodeURIComponent(rulark)}`, setting("ACTIONS_ID_TOKEN_REQUEST_TOKEN"));
  const response = await fetch(`${rulark}/status-evidence`, {
    method: "POST",
    // A Rulark without the route sends the request to its sign-in page.
    redirect: "manual",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      pullRequests: merged.map((pr) => ({ number: pr.number, mergedAt: pr.merged_at, description: pr.body ?? "" })),
      deployment: deployment ? { id: deployment.id, pullRequests: merged.filter((pr) => deployedCommits.has(pr.merge_commit_sha)).map((pr) => pr.number) } : null,
      tests: testReport && (readReport(testReport) ?? []),
    }),
  });
  if (!response.ok) throw new Error(`Rulark answered ${response.status}: ${await response.text()}`);
  const { ignored } = (await response.json()) as { ignored: string[] };
  console.log(`Rulark has the evidence of ${merged.length} merged pull requests${deployment ? ` and deployment ${deployment.id}` : ""}.`);
  for (const line of ignored) console.log(`::warning::Implements line ignored. ${line}`);
}

function readReport(path: string) {
  try {
    return namedTests(JSON.parse(readFileSync(path, "utf8")) as VitestReport);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    console.log(`::warning::${path} does not exist, so no test counts as passed.`);
    return undefined;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main(process.argv[2]);
