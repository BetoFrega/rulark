import { execFileSync } from "node:child_process";

// In a process of its own, where the seams of package.json lead to PostgreSQL.
export default () => void execFileSync("tsx", ["test/copy-seed.ts"], { stdio: "inherit" });
