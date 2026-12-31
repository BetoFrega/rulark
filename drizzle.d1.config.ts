import { defineConfig } from "drizzle-kit";

// What the spaces share, in D1 (ADR 0010). npm run db:generate writes its migrations too.
export default defineConfig({
  dialect: "sqlite",
  schema: ["./src/db/shared-sqlite-schema.ts", "./src/cloud/sqlite-schema.ts"],
  out: "./drizzle/d1",
});
