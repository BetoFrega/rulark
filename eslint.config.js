import js from "@eslint/js";
import tseslint from "typescript-eslint";

// src/cloud imports its own files with "./", so these allow them.
const notCloud = { group: ["**/cloud/**"], message: "Only Rulark Cloud runs src/cloud: a hosted Rulark is built without it (ADR 0008)." };
const notCloudDynamic = { selector: "ImportExpression[source.value=/(^|\\u002F)cloud\\u002F/]", message: notCloud.message };

const onlyAtomically = { selector: ":matches(CallExpression[callee.property.name='transaction'], CallExpression[callee.property.value='transaction'])", message: "Open a transaction with atomically (src/db/client.ts)." };

const nodeOnly = {
  paths: [
    ...["fs", "net", "tls", "http", "https", "child_process", "path", "os", "buffer", "crypto", "@hono/node-server"].map((name) => ({
      name,
      message: "Node-only module: keep src portable to Workers (ADR 0002). Use it only in src/entry/node*.ts.",
    })),
  ],
  patterns: [
    { group: ["node:*", "fs/*"], message: "Node-only module: keep src portable to Workers (ADR 0002). Use it only in src/entry/node*.ts." },
    notCloud,
  ],
};

export default tseslint.config(
  { ignores: ["node_modules", "dist", ".wrangler", "drizzle"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Portability fitness function (ADR 0002): app code runs on Node, Workers and Kubernetes.
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/entry/node*.ts"],
    rules: {
      "no-restricted-imports": ["error", nodeOnly],
      "no-restricted-properties": [
        "error",
        { object: "process", property: "env", message: "Pass configuration in from an entry file (ADR 0002)." },
      ],
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: { "no-restricted-syntax": ["error", notCloudDynamic, onlyAtomically] },
  },
  {
    files: ["src/entry/node*.ts"],
    rules: { "no-restricted-imports": ["error", { patterns: [notCloud] }] },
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
