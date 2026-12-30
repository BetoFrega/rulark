// Builds the Worker of a hosted Rulark and the one of Rulark Cloud without publishing them, and fails when code of
// src/cloud is in the first one (ADR 0008). It reads what the bundler included, so a dynamic import() counts too.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { experimental_readRawConfig } from "wrangler";

const HOSTED = "wrangler.hosted.jsonc";
const CLOUD = "wrangler.jsonc";

function cloudFilesIn(config: string, outdir: string): string[] {
  execFileSync("wrangler", ["deploy", "--dry-run", "--config", config, "--outdir", outdir, "--metafile"], {
    stdio: "inherit",
    env: { ...process.env, WRANGLER_SEND_METRICS: "false" },
  });
  const { inputs } = JSON.parse(readFileSync(`${outdir}/bundle-meta.json`, "utf8")) as { inputs: Record<string, unknown> };
  return Object.keys(inputs).filter((file) => file.startsWith("src/cloud/"));
}

function runtimeSettings(config: string) {
  const { rawConfig } = experimental_readRawConfig({ config });
  return {
    shared: {
      compatibilityDate: rawConfig.compatibility_date,
      compatibilityFlags: rawConfig.compatibility_flags,
      observability: rawConfig.observability,
      rateLimits: rawConfig.ratelimits?.map(({ name, simple }) => ({ name, simple })),
      databases: rawConfig.hyperdrive?.map(({ binding }) => binding),
      crons: rawConfig.triggers?.crons,
    },
    vars: Object.keys(rawConfig.vars ?? {}),
  };
}

const failures: string[] = [];

const leaked = cloudFilesIn(HOSTED, "dist/hosted");
if (leaked.length) failures.push(`A hosted Rulark must not contain code of Rulark Cloud: ${leaked.join(", ")}`);
// Without this, a change in how the bundler writes paths would make the check above pass for any code.
if (!cloudFilesIn(CLOUD, "dist/cloud").includes("src/cloud/worker.ts")) failures.push("The bundle of Rulark Cloud does not list src/cloud/worker.ts");

// The tests run with the hosted configuration, so Rulark Cloud has to run with the same runtime settings and have every
// binding and variable of it. The name, address and ids belong to each instance.
const hosted = runtimeSettings(HOSTED);
const cloud = runtimeSettings(CLOUD);
if (!isDeepStrictEqual(hosted.shared, cloud.shared)) {
  failures.push(`Runtime settings differ. ${HOSTED}: ${JSON.stringify(hosted.shared)} ${CLOUD}: ${JSON.stringify(cloud.shared)}`);
}
const missing = hosted.vars.filter((name) => !cloud.vars.includes(name));
if (missing.length) failures.push(`${CLOUD} lacks variables of ${HOSTED}: ${missing.join(", ")}`);

for (const failure of failures) console.error(failure);
process.exitCode = failures.length ? 1 : 0;
