import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const COPY_DATABASE = "postgres://postgres:postgres@127.0.0.1:5432/rulark_test_copy";

const path = (file: string) => new URL(`./${file}`, import.meta.url).pathname;
const testEnv = (file: string) => ({ "#test-env": path(`test/${file}`) });

// The migrations of a space's SQLite database are imported as text, as Wrangler imports them with a Text rule.
const sqlText = { name: "sql-text", transform: (code: string, id: string) => (id.endsWith(".sql") ? `export default ${JSON.stringify(code)};` : undefined) };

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
          alias: { ...testEnv("env.workers.ts"), "#space-tables": path("src/db/space-sqlite-schema.ts"), "#store": path("src/db/sqlite-store.ts"), "#members": path("src/db/sqlite-members.ts"), "#shared-tables": path("src/db/shared-sqlite-schema.ts") },
        },
        test: { name: "space-core", include: ["test/durable-object/*.space-test.ts"] },
      },
    ],
  },
});
