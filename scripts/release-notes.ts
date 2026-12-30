// Prints the notes of a released version from CHANGELOG.md, and fails when they do not say what changed
// and what to do to update. The release job of CI publishes what this prints.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const REQUIRED = ["Changes", "To update"];

export function releaseNotes(changelog: string, version: string): string {
  const section = changelog.split(/^## /m).find((part) => part.startsWith(`${version}\n`));
  if (!section) throw new Error(`CHANGELOG.md has no section "## ${version}"`);
  const notes = section.slice(version.length).trim();
  for (const heading of REQUIRED) {
    const body = notes.split(/^### /m).find((part) => part.startsWith(`${heading}\n`));
    if (!body?.slice(heading.length).trim()) throw new Error(`The notes of ${version} need text under "### ${heading}"`);
  }
  return `${notes}\n`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.stdout.write(releaseNotes(readFileSync("CHANGELOG.md", "utf8"), process.argv[2] ?? ""));
}
