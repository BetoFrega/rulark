import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const testEnv = (file: string) => ({ "#test-env": new URL(`./test/${file}`, import.meta.url).pathname });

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
          cloudflareTest({
            main: "./test/durable-object/worker.ts",
            miniflare: { compatibilityDate: "2026-08-01", compatibilityFlags: ["nodejs_compat"], durableObjects: { SPACE: { className: "Space", useSQLite: true } } },
          }),
        ],
        test: {
          name: "durable-object",
          include: ["test/durable-object/*.do-test.ts"],
        },
      },
    ],
  },
});
