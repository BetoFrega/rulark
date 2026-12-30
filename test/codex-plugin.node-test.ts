import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// The real Codex, at the version CI installs, reading this repository's plugin. Codex calls the servers it lists, so its
// proxy is a closed port: the test reaches no model and no server.
// Without CODEX_BIN it is skipped on a developer's machine and fails in CI.
const codexBin = process.env.CODEX_BIN;

describe.skipIf(!codexBin && !process.env.CI)("the rulark plugin in Codex", () => {
  let home: string;
  const closed = "http://127.0.0.1:9";
  const codex = (...args: string[]) => {
    const env = { PATH: process.env.PATH, HOME: home, CODEX_HOME: home, HTTP_PROXY: closed, HTTPS_PROXY: closed };
    return execFileSync(codexBin!, args, { cwd: home, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 30_000 });
  };
  const servers = () => codex("mcp", "list");

  beforeAll(() => {
    home = mkdtempSync(join(tmpdir(), "codex-"));
    codex("plugin", "marketplace", "add", resolve("."));
    codex("plugin", "add", "rulark@rulark");
  });
  afterAll(() => rmSync(home, { recursive: true, force: true }));

  it("RULARK-201 v1: gives Codex the server of Rulark Cloud and every skill of the plugin", () => {
    expect(servers()).toMatch(/^rulark\s+https:\/\/rulark\.frega\.dev\/mcp\s/m);
    const listed = [...codex("debug", "prompt-input", "hi").matchAll(/- rulark:([a-z-]+):/g)].map((m) => m[1]);
    expect(listed.sort()).toEqual(readdirSync("plugin/skills").sort());
  });

  it("RULARK-201 v1: lets the person point the server named rulark at their own Rulark", () => {
    codex("mcp", "add", "rulark", "--url", "http://127.0.0.1:9/mcp");
    expect(servers()).toMatch(/^rulark\s+http:\/\/127\.0\.0\.1:9\/mcp\s/m);
  });
});
