import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { releaseNotes } from "../scripts/release-notes";

const changelog = readFileSync("CHANGELOG.md", "utf8");
const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };

const complete = "# Changelog\n\n## 0.2.0\n\n### Changes\n\n- B\n\n### To update\n\nNothing else to do.\n\n## 0.1.0\n\n### Changes\n\n- A\n";

describe("RULARK-199 v1: release notes", () => {
  it("are the section of that version alone", () => {
    expect(releaseNotes(complete, "0.2.0")).toBe("### Changes\n\n- B\n\n### To update\n\nNothing else to do.\n");
  });

  it("are refused without what changed or what to do to update", () => {
    expect(() => releaseNotes(complete, "0.1.0")).toThrow("To update");
    expect(() => releaseNotes(complete.replace("- B", ""), "0.2.0")).toThrow("Changes");
  });

  it("are refused for a version the changelog does not have", () => {
    expect(() => releaseNotes(complete, "0.3.0")).toThrow("no section");
  });

  it("are complete in this repository for the version to publish next", () => {
    expect(() => releaseNotes(changelog, version === "0.0.0" ? "Unreleased" : version)).not.toThrow();
  });
});
