import { defineConfig } from "drizzle-kit";

// The tables of one space. npm run db:generate writes a migration here and in drizzle.config.ts's folder.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/space-schema.ts",
  out: "./drizzle/space",
});
