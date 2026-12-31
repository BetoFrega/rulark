import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { docsModule } from "../scripts/build-docs";

describe("documentation", () => {
  it("src/docs/pages.ts holds the pages of docs/guide as they are (run npm run docs:build)", () => {
    expect(readFileSync(new URL("../src/docs/pages.ts", import.meta.url), "utf8")).toBe(docsModule());
  });
});
