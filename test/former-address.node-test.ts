import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

// Rulark Cloud answers at its former address only for what was set up with it (ADR 0003), so nothing here points there.
it("names the former address of Rulark Cloud only in its Wrangler configurations", () => {
  const host = /"FORMER_URL": "https:\/\/([^"]+)"/.exec(readFileSync("wrangler.d1.jsonc", "utf8"))![1]!;
  const files = execFileSync("git", ["grep", "--untracked", "-lF", host], { encoding: "utf8" }).trim().split("\n");
  expect(files).toEqual(["wrangler.d1.jsonc", "wrangler.jsonc"]);
});
