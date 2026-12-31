// Writes src/docs/pages.ts from docs/guide, so that every runtime serves the documentation of the version it runs: none
// of them reads a Markdown file the same way. Run `npm run docs:build` after changing a page.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../docs/guide/", import.meta.url));

export function docsModule(): string {
  const files = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".md"))
    .sort();
  const pages = Object.fromEntries(files.map((file) => [file.replaceAll("\\", "/").replace(/\.md$/, ""), readFileSync(root + file, "utf8")]));
  return `// Generated from docs/guide by scripts/build-docs.ts. Do not edit.\nexport const pages: Record<string, string> = ${JSON.stringify(pages, null, 2)};\n`;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(fileURLToPath(new URL("../src/docs/pages.ts", import.meta.url)), docsModule());
