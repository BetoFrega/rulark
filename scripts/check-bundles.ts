// Builds the Worker of a hosted Rulark, the one on D1, its local one and the two of Rulark Cloud without publishing them, and fails when code of
// src/cloud is in any but the last two (ADR 0008). It reads what the bundler included, so a dynamic import() counts too.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import { experimental_readRawConfig, unstable_readConfig } from "wrangler";

const HOSTED = "wrangler.hosted.jsonc";
const CLOUD = "wrangler.jsonc";
const D1 = "wrangler.d1.jsonc";

function cloudFilesIn(config: string, outdir: string, ...environment: string[]): string[] {
  execFileSync("wrangler", ["deploy", "--dry-run", "--config", config, "--outdir", outdir, "--metafile", ...environment], {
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

const leaked = [...cloudFilesIn(HOSTED, "dist/hosted"), ...cloudFilesIn(D1, "dist/d1", "--env", ""), ...cloudFilesIn(D1, "dist/local", "--env", "local")];
if (leaked.length) failures.push(`A hosted Rulark must not contain code of Rulark Cloud: ${leaked.join(", ")}`);
// Without this, a change in how the bundler writes paths would make the check above pass for any code.
if (!cloudFilesIn(CLOUD, "dist/cloud").includes("src/cloud/worker.ts")) failures.push("The bundle of Rulark Cloud does not list src/cloud/worker.ts");
cloudFilesIn(D1, "dist/d1-cloud", "--env", "cloud");
cloudFilesIn(D1, "dist/d1-copy", "--env", "copy");
// The Worker that copies stands in for the one of Rulark Cloud, so it has its name and addresses, or the former goes on writing.
const addressOf = (env: string) => (({ name, workers_dev, routes }) => ({ name, workers_dev, routes }))(unstable_readConfig({ config: D1, env }));
if (!isDeepStrictEqual(addressOf("copy"), addressOf("cloud"))) failures.push(`${D1}: env.copy has another name or address than env.cloud`);

// The tests run with the hosted configuration, so Rulark Cloud has to run with the same runtime settings and have every
// binding and variable of it. The name, address and ids belong to each instance.
const hosted = runtimeSettings(HOSTED);
const cloud = runtimeSettings(CLOUD);
if (!isDeepStrictEqual(hosted.shared, cloud.shared)) {
  failures.push(`Runtime settings differ. ${HOSTED}: ${JSON.stringify(hosted.shared)} ${CLOUD}: ${JSON.stringify(cloud.shared)}`);
}
const missing = hosted.vars.filter((name) => !cloud.vars.includes(name));
if (missing.length) failures.push(`${CLOUD} lacks variables of ${HOSTED}: ${missing.join(", ")}`);

// The configuration on D1 takes the place of the hosted one at the switch, so only the database may differ.
const d1 = runtimeSettings(D1);
if (!isDeepStrictEqual({ ...hosted.shared, databases: undefined }, d1.shared) || !isDeepStrictEqual(hosted.vars, d1.vars)) {
  failures.push(`Runtime settings differ. ${HOSTED}: ${JSON.stringify(hosted)} ${D1}: ${JSON.stringify(d1)}`);
}
// The same for Rulark Cloud, whose values come over at the switch.
const named = ({ vars, send_email: email, ratelimits }: { vars?: object; send_email?: { name: string }[]; ratelimits?: { name: string; simple: unknown }[] } = {}) => ({
  vars: Object.keys(vars ?? {}).sort(),
  email: email?.map(({ name }) => name),
  rateLimits: ratelimits?.map(({ name, simple }) => ({ name, simple })),
});
const cloudNow = named(experimental_readRawConfig({ config: CLOUD }).rawConfig);
const cloudNext = named(experimental_readRawConfig({ config: D1 }).rawConfig.env?.cloud);
if (!isDeepStrictEqual(cloudNow, cloudNext)) failures.push(`Settings differ. ${CLOUD}: ${JSON.stringify(cloudNow)} ${D1}, env.cloud: ${JSON.stringify(cloudNext)}`);
// A seam without its alias would bundle the PostgreSQL side, which only fails when a query runs.
const { imports } = JSON.parse(readFileSync("package.json", "utf8")) as { imports: Record<string, string> };
const aliases = experimental_readRawConfig({ config: D1 }).rawConfig.alias ?? {};
const unaliased = Object.keys(imports).filter((seam) => !(seam in aliases));
if (unaliased.length) failures.push(`${D1} lacks the alias of ${unaliased.join(", ")}`);

for (const failure of failures) console.error(failure);
process.exitCode = failures.length ? 1 : 0;
