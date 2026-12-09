import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Workers entry file", () => {
  it("imports every test file", () => {
    const dir = new URL(".", import.meta.url);
    const tests = readdirSync(dir).filter((f) => f.endsWith(".test.ts")).map((f) => `./${f.replace(/\.ts$/, "")}`);
    const entry = readFileSync(new URL("workers.entry.ts", dir), "utf8");
    const imported = [...entry.matchAll(/^import "(.+)";$/gm)].map((m) => m[1]);
    expect(imported.sort()).toEqual(tests.sort());
  });
});
