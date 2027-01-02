import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";
import { experimental_readRawConfig } from "wrangler";

const COPY_DATABASE = "postgres://postgres:postgres@127.0.0.1:5432/rulark_test_copy";

const path = (file: string) => new URL(`./${file}`, import.meta.url).pathname;
const testEnv = (file: string) => ({ "#test-env": path(`test/${file}`) });

// The migrations of a space's SQLite database are imported as text, as Wrangler imports them with a Text rule.
const sqlText = { name: "sql-text", transform: (code: string, id: string) => (id.endsWith(".sql") ? `export default ${JSON.stringify(code)};` : undefined) };

// The SQLite side of the seams in package.json. Vitest does not read these aliases from the Wrangler configuration by itself.
const sqliteSide = Object.fromEntries(Object.entries(experimental_readRawConfig({ config: path("wrangler.d1.jsonc") }).rawConfig.alias ?? {}).map(([name, file]) => [name, path(file)]));

// The variables and secrets of the Worker on D1, which its object reads too.
const signInVars = {
  BETTER_AUTH_URL: "https://rulark.test",
  BETTER_AUTH_SECRET: "test-secret-not-for-production-0123456789abcdef",
  GITHUB_CLIENT_ID: "test-github-client-id",
  GITHUB_CLIENT_SECRET: "test-github-client-secret",
  ALLOWED_GITHUB_IDS: "1,2,4",
  RULARK_MASTER_KEY: "test-master-key-not-for-production",
};

// The same suite runs on Node and inside the Workers runtime (ADR 0002, portability).
// Each project uses its own database, so the two can run at the same time.
export default defineConfig({
  test: {
    globalSetup: ["test/global-setup.ts"],
    projects: [
      {
        resolve: { alias: testEnv("env.node.ts") },
        test: {
          name: "node",
          include: ["test/**/*.test.ts", "test/**/*.node-test.ts"],
          fileParallelism: false,
        },
      },
      {
        plugins: [cloudflareTest({ remoteBindings: false, wrangler: { configPath: "./wrangler.hosted.jsonc" } })],
        resolve: { alias: testEnv("env.workers.ts") },
        test: {
          name: "workers",
          include: ["test/workers.entry.ts"],
        },
      },
      {
        plugins: [
          sqlText,
          cloudflareTest(async () => ({
            main: "./test/durable-object/worker.ts",
            miniflare: {
              compatibilityDate: "2026-08-01",
              compatibilityFlags: ["nodejs_compat"],
              durableObjects: { SPACE: { className: "Space", useSQLite: true } },
              d1Databases: ["DB"],
              // The PostgreSQL that the copy reads.
              hyperdrives: { HYPERDRIVE: COPY_DATABASE },
              bindings: { MIGRATIONS: await readD1Migrations("./drizzle/d1") },
            },
          })),
        ],
        resolve: { alias: testEnv("env.workers.ts") },
        test: {
          name: "durable-object",
          include: ["test/durable-object/*.do-test.ts"],
        },
      },
      {
        plugins: [sqlText, cloudflareTest(async () => ({ remoteBindings: false, main: "./test/durable-object/space-worker.ts", miniflare: { compatibilityDate: "2026-08-01", compatibilityFlags: ["nodejs_compat"], durableObjects: { SPACE: { className: "Space", useSQLite: true } }, d1Databases: ["DB"], bindings: { MIGRATIONS: await readD1Migrations("./drizzle/d1") } } }))],
        resolve: {
          alias: { ...testEnv("env.workers.ts"), ...sqliteSide },
        },
        test: { name: "space-core", include: ["test/durable-object/*.space-test.ts"] },
      },
      {
        // The Worker on D1, with the entry and the bindings of its own configuration.
        plugins: [sqlText, cloudflareTest(async () => ({ remoteBindings: false, wrangler: { configPath: "./wrangler.d1.jsonc" }, miniflare: { bindings: { MIGRATIONS: await readD1Migrations("./drizzle/d1"), ...signInVars } } }))],
        resolve: { alias: { ...testEnv("env.workers.ts"), ...sqliteSide } },
        test: { name: "d1-worker", include: ["test/durable-object/*.worker-test.ts"] },
      },
      {
        // The same for Rulark Cloud.
        plugins: [sqlText, cloudflareTest(async () => ({ remoteBindings: false, wrangler: { configPath: "./wrangler.d1.jsonc", environment: "cloud" }, miniflare: { bindings: { MIGRATIONS: await readD1Migrations("./drizzle/d1"), ...signInVars, OPERATOR_GITHUB_ID: "1" } } }))],
        resolve: { alias: { ...testEnv("env.workers.ts"), ...sqliteSide } },
        test: { name: "d1-cloud", include: ["test/durable-object/*.cloud-test.ts"] },
      },
      {
        // The Worker that moves Rulark Cloud there, from the PostgreSQL that test/copy-seed.ts fills.
        plugins: [sqlText, cloudflareTest(async () => ({ remoteBindings: false, wrangler: { configPath: "./wrangler.d1.jsonc", environment: "copy" }, miniflare: { bindings: { MIGRATIONS: await readD1Migrations("./drizzle/d1"), ...signInVars } } }))],
        resolve: { alias: { ...testEnv("env.workers.ts"), ...sqliteSide } },
        test: { name: "d1-copy", globalSetup: ["test/copy-setup.ts"], include: ["test/durable-object/*.copy-test.ts"] },
      },
    ],
  },
});
