import { importPKCS8, SignJWT } from "jose";
import type { CheckResult } from "./core/pr-check";

export interface GitHubAppConfig {
  id: string;
  // The PEM file that GitHub gives for the app.
  privateKey: string;
  webhookSecret: string;
}

export interface Repository {
  id: number;
  // owner/name.
  full_name: string;
}

export interface GitHubPullRequest {
  number: number;
  body: string | null;
  head: { sha: string };
  base: { ref: string };
}

export const CHECK_NAME = "Rulark";

const API = "https://api.github.com";

export function githubApp({ id, privateKey }: GitHubAppConfig, send: typeof fetch = (input, init) => fetch(input, init)) {
  async function request(method: string, path: string, token: string, body?: unknown): Promise<Response> {
    return send(`${API}${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "user-agent": "Rulark", "x-github-api-version": "2022-11-28", ...(body !== undefined && { "content-type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  async function read<T>(method: string, path: string, token: string, body?: unknown): Promise<T> {
    const response = await request(method, path, token, body);
    if (!response.ok) throw new Error(`GitHub answered ${response.status} to ${method} ${path.split("?")[0]}`);
    return (await response.json()) as T;
  }

  // https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app
  async function appToken(): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    return new SignJWT().setProtectedHeader({ alg: "RS256" }).setIssuer(id).setIssuedAt(now - 60).setExpirationTime(now + 540).sign(await importPKCS8(asPkcs8(privateKey), "RS256"));
  }

  // What the app can do in one repository that has it installed.
  async function inInstallation(installation: number, { id: repositoryId, full_name: repository }: Repository) {
    // A token for this repository alone, and for no more than a check needs.
    const scope = { repository_ids: [repositoryId], permissions: { checks: "write", pull_requests: "read" } };
    const { token } = await read<{ token: string }>("POST", `/app/installations/${installation}/access_tokens`, await appToken(), scope);
    return {
      pullRequest: (number: number) => read<GitHubPullRequest>("GET", `/repos/${repository}/pulls/${number}`, token),
      async openPullRequestsIntoMain(): Promise<GitHubPullRequest[]> {
        const all: GitHubPullRequest[] = [];
        for (let page = 1; ; page++) {
          const found = await read<GitHubPullRequest[]>("GET", `/repos/${repository}/pulls?state=open&base=main&per_page=100&page=${page}`, token);
          all.push(...found);
          if (found.length < 100) return all;
        }
      },
      async addCheck(headSha: string, { conclusion, title, summary }: CheckResult): Promise<void> {
        await read("POST", `/repos/${repository}/check-runs`, token, { name: CHECK_NAME, head_sha: headSha, status: "completed", conclusion, output: { title, summary } });
      },
    };
  }

  return {
    inInstallation,
    // Undefined when the app is not installed in the repository.
    async installationOf(repository: string): Promise<number | undefined> {
      const path = `/repos/${repository}/installation`;
      const response = await request("GET", path, await appToken());
      if (response.status === 404) return undefined;
      if (!response.ok) throw new Error(`GitHub answered ${response.status} to GET ${path}`);
      return ((await response.json()) as { id: number }).id;
    },
  };
}

// GitHub gives the key as PKCS#1 ("RSA PRIVATE KEY"), and Web Crypto reads PKCS#8, which is the same key in an envelope that
// names the algorithm (RFC 5208).
function asPkcs8(pem: string): string {
  if (!pem.includes("BEGIN RSA PRIVATE KEY")) return pem.trim();
  const key = Uint8Array.from(atob(pem.replace(/-----[^-]+-----|\s/g, "")), (c) => c.charCodeAt(0));
  // Version 0, then the algorithm rsaEncryption without parameters.
  const head = [0x02, 0x01, 0x00, 0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00];
  const der = tagged(0x30, [...head, ...tagged(0x04, [...key])]);
  return `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...der)).replace(/.{64}/g, "$&\n")}\n-----END PRIVATE KEY-----`;
}

// One DER element: its tag, its length and its content.
function tagged(tag: number, content: number[]): number[] {
  const length: number[] = [];
  for (let rest = content.length; rest > 0; rest >>= 8) length.unshift(rest & 0xff);
  return [tag, ...(content.length < 128 ? [content.length] : [0x80 | length.length, ...length]), ...content];
}
