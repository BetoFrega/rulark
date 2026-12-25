// Builds the Worker of a hosted Rulark and the one of Rulark Cloud without publishing them, and fails when code of
// src/cloud is in the first one (ADR 0008). It reads what the bundler included, so a dynamic import() counts too.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { experimental_readRawConfig } from "wrangler";

const HOSTED = "wrangler.jsonc";
const CLOUD = "wrangler.cloud.jsonc";

function cloudFilesIn(config: string, outdir: string): string[] {
  execFileSync("wrangler", ["deploy", "--dry-run", "--config", config, "--outdir", outdir, "--metafile"], {
    stdio: "inherit",
    env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
  });
  const { inputs } = JSON.parse(readFileSync(`${outdir}/bundle-meta.json`, "utf8")) as { inputs: Record<string, unknown> };
  return Object.keys(inputs).filter((file) => file.startsWith("src/cloud/"));
}

const failures: string[] = [];

const leaked = cloudFilesIn(HOSTED, "dist/hosted");
if (leaked.length) failures.push(`A hosted Rulark must not contain code of Rulark Cloud: ${leaked.join(", ")}`);
// Without this, a change in how the bundler writes paths would make the check above pass for any code.
if (!cloudFilesIn(CLOUD, "dist/cloud").includes("src/cloud/worker.ts")) failures.push("The bundle of Rulark Cloud does not list src/cloud/worker.ts");

// The tests run with the hosted configuration, so Rulark Cloud has to run with the same runtime settings.
const hosted = experimental_readRawConfig({ config: HOSTED }).rawConfig;
const cloud = experimental_readRawConfig({ config: CLOUD }).rawConfig;
const ownValues = ["main", "vars", "hyperdrive"];
for (const key of Object.keys(hosted).filter((name) => !ownValues.includes(name)) as (keyof typeof hosted)[]) {
  if (!isDeepStrictEqual(hosted[key], cloud[key])) failures.push(`"${key}" differs between ${HOSTED} and ${CLOUD}`);
}

for (const failure of failures) console.error(failure);
process.exitCode = failures.length ? 1 : 0;
