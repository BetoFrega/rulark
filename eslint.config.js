import js from "@eslint/js";
import tseslint from "typescript-eslint";

const nodeOnly = {
  paths: [
    ...["fs", "net", "tls", "http", "https", "child_process", "path", "os", "buffer", "crypto", "@hono/node-server"].map((name) => ({
      name,
      message: "Node-only module: keep src portable to Workers (ADR 0002). Use it only in src/entry/node*.ts.",
    })),
  ],
  patterns: [
    { group: ["node:*", "fs/*"], message: "Node-only module: keep src portable to Workers (ADR 0002). Use it only in src/entry/node*.ts." },
  ],
};

export default tseslint.config(
  { ignores: ["node_modules", "dist", ".wrangler", "drizzle"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Portability fitness function (ADR 0002): app code runs on Node, Workers and Kubernetes.
    files: ["src/**/*.ts"],
    ignores: ["src/entry/node.ts", "src/entry/node-main.ts", "src/entry/node-stdio-main.ts"],
    rules: {
      "no-restricted-imports": ["error", nodeOnly],
      "no-restricted-properties": [
        "error",
        { object: "process", property: "env", message: "Pass configuration in from an entry file (ADR 0002)." },
      ],
    },
  },
  {
    // Module fitness function (ADR 0002): the domain core knows nothing about its adapters.
    files: ["src/core/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          ...nodeOnly,
          patterns: [
            ...nodeOnly.patterns,
            { group: ["hono", "hono/*", "@modelcontextprotocol/*", "../mcp/*", "../web/*", "../entry/*", "../app"], message: "The core must not depend on adapters (ADR 0002)." },
          ],
        },
      ],
    },
  },
);
