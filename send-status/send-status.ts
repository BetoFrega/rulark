// The GitHub Action that sends a Rulark the evidence for the marks of a product's Rules (ADR 0004, ADR 0007). It has no
// dependency, so nothing installed can read the job's token.
import { execFileSync } from "node:child_process";
import { globSync, readFileSync } from "node:fs";
import { junitOutcomes } from "./junit.ts";

interface PullRequest {
  number: number;
  merged_at: string | null;
  merge_commit_sha: string;
  body: string | null;
}

interface VitestReport {
  testResults: { status: string; assertionResults: { fullName: string; status: string }[] }[];
}

// https://playwright.dev/docs/api/class-testcase#test-case-outcome lists the statuses. A test that is expected to fail, as
// test.fail marks it, is "expected" when it fails.
interface PlaywrightSuite {
  title: string;
  suites?: PlaywrightSuite[];
  specs: { title: string; tests: { expectedStatus: string; status: string }[] }[];
}

interface PlaywrightReport {
  suites: PlaywrightSuite[];
  // What failed outside a test, such as a file that did not load.
  errors: unknown[];
}

interface Outcome {
  name: string;
  passed: boolean;
}

function vitestOutcomes({ testResults }: VitestReport): { complete: boolean; tests: Outcome[] } {
  return {
    complete: testResults.every((file) => file.status === "passed" || file.assertionResults.length > 0),
    tests: testResults.flatMap((file) => file.assertionResults).map((test) => ({ name: test.fullName, passed: test.status === "passed" })),
  };
}

function playwrightOutcomes({ suites, errors }: PlaywrightReport): { complete: boolean; tests: Outcome[] } {
  const inSuite = ({ specs, suites = [] }: PlaywrightSuite, path: string[]): Outcome[] => [
    ...specs.map((spec) => ({
      name: [...path, spec.title].join(" "),
      passed: spec.tests.every(({ expectedStatus, status }) => expectedStatus === "passed" && (status === "expected" || status === "flaky")),
    })),
    ...suites.flatMap((suite) => inSuite(suite, [...path, suite.title])),
  ];
  return { complete: errors.length === 0, tests: suites.flatMap((file) => inSuite(file, [])) };
}

const NAMED_RULE = /\b[A-Z]{2,10}-\d/i;

// The outcome of each test that names a version of a Rule, as in SHOP-005 v1 or SHOP_005_v1. A report that is missing or
// incomplete could name any of them, so then none passed.
function namedTests(paths: string[]): Outcome[] {
  // A pattern such as TEST-*.xml stands for every file it matches. One that matches none is read as it is, and is missing.
  const files = paths.flatMap((path) => {
    const matched = /[*?]/.test(path) ? globSync(path).sort() : [];
    return matched.length > 0 ? matched : [path];
  });
  const reports = files.map((file) => {
    const report = readReport(file);
    if (report && !report.complete) console.log(`::warning::${file} shows tests that did not load or run, so no test counts as passed.`);
    return report;
  });
  const complete = reports.every((report) => report?.complete);
  return reports
    .flatMap((report) => report?.tests ?? [])
    .filter(({ name }) => /(?<![A-Z0-9])[A-Z]{2,10}[-_]\d+[ _]v\d/i.test(name))
    .map(({ name, passed }) => ({ name, passed: complete && passed }));
}

function readReport(path: string): ReturnType<typeof vitestOutcomes> | undefined {
  let text: string;
  try {
    text = readFileSync(path, "utf8").replace(/^\uFEFF/, "");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    console.log(`::warning::${path} does not exist, so no test counts as passed.`);
    return undefined;
  }
  if (text.trimStart().startsWith("<")) return junitOutcomes(text, path);
  const report = JSON.parse(text) as VitestReport | PlaywrightReport;
  if ("testResults" in report) return vitestOutcomes(report);
  if ("suites" in report) return playwrightOutcomes(report);
  throw new Error(`${path} is not a JSON report of Vitest, Jest or Playwright`);
}

function setting(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

// GitHub passes each input of the action in a variable: https://docs.github.com/en/actions/reference/workflows-and-actions/metadata-syntax#inputs
const input = (name: string) => setting(`INPUT_${name.toUpperCase()}`);

async function read<T>(url: string, token: string): Promise<T> {
  const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(`${url.split("?")[0]} answered ${response.status}: ${await response.text()}`);
  return (await response.json()) as T;
}

const github = <T>(path: string) => read<T>(`${setting("GITHUB_API_URL")}/repos/${setting("GITHUB_REPOSITORY")}/${path}`, input("github-token"));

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

async function main() {
  const merged: (PullRequest & { merged_at: string })[] = [];
  for await (const pr of pages<PullRequest>("pulls?state=closed&base=main")) if (pr.merged_at) merged.push({ ...pr, merged_at: pr.merged_at });

  const deployment = await latestDeployment();
  const deployedCommits = new Set(deployment && execFileSync("git", ["rev-list", deployment.sha], { encoding: "utf8", maxBuffer: 2 ** 30 }).split("\n"));

  const testReports = (process.env["INPUT_TEST-REPORTS"] ?? "").split("\n").map((path) => path.trim()).filter(Boolean);
  const rulark = input("rulark-url");
  const { value: token } = await read<{ value: string }>(`${setting("ACTIONS_ID_TOKEN_REQUEST_URL")}&audience=${encodeURIComponent(rulark)}`, setting("ACTIONS_ID_TOKEN_REQUEST_TOKEN"));
  const response = await fetch(`${rulark}/status-evidence`, {
    method: "POST",
    // A Rulark without the route sends the request to its sign-in page.
    redirect: "manual",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({
      product: input("product"),
      pullRequests: merged.map((pr) => ({ number: pr.number, mergedAt: pr.merged_at, description: pr.body && NAMED_RULE.test(pr.body) ? pr.body : "" })),
      deployment: deployment ? { id: deployment.id, pullRequests: merged.filter((pr) => deployedCommits.has(pr.merge_commit_sha)).map((pr) => pr.number) } : null,
      tests: testReports.length > 0 ? namedTests(testReports) : undefined,
    }),
  });
  if (!response.ok) throw new Error(`Rulark answered ${response.status}: ${await response.text()}`);
  const { ignored } = (await response.json()) as { ignored: string[] };
  console.log(`Rulark has the evidence of ${merged.length} merged pull requests${deployment ? ` and deployment ${deployment.id}` : ""}.`);
  for (const line of ignored) console.log(`::warning::Implements line ignored. ${line}`);
}

await main();
