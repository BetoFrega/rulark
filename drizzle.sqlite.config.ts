import { defineConfig } from "drizzle-kit";

// The tables of one space in its Durable Object (ADR 0010). npm run db:generate writes its migrations too.
export default defineConfig({
  dialect: "sqlite",
  driver: "durable-sqlite",
  schema: "./src/db/space-sqlite-schema.ts",
  out: "./drizzle/sqlite-space",
});
