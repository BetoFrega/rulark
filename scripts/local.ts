// Starts Rulark on this machine with one command: PostgreSQL in Docker, the migrations, then the app. A DATABASE_URL that
// is already set replaces the PostgreSQL in Docker.
import { execFileSync } from "node:child_process";

if (!process.env.DATABASE_URL) {
  execFileSync("docker", ["compose", "up", "-d", "--wait"], { stdio: "inherit" });
  process.env.DATABASE_URL = "postgres://postgres:postgres@127.0.0.1:5432/rulark";
}
await import("./migrate");
await import("../src/entry/node-main");
