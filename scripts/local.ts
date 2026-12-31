// npm run local: starts Rulark on this machine and shows the link that signs its person in (RULARK-302, RULARK-305).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { unstable_startWorker } from "wrangler";
import { replaceLink } from "../src/core/local-link";
import { newToken } from "../src/core/tokens";

const DATA = ".rulark-local";
const SECRETS = `${DATA}/secrets.env`;
const URL = "http://localhost:8787";
const here = ["--config", "wrangler.d1.jsonc", "--env", "local", "--persist-to", DATA];
process.env.WRANGLER_SEND_METRICS = "false";
// Wrangler's page for the local data writes to it without a sign-in, so any program on this machine could approve a Rule.
process.env.X_LOCAL_EXPLORER = "false";
// What it prints is shown only when it fails.
const d1 = (...args: string[]) => execFileSync("wrangler", ["d1", ...args, "--local", ...here], { stdio: "pipe" });

// Wrangler waits without a word when the port is taken, and another start would replace the link of the Rulark that runs there.
const free = await new Promise<boolean>((resolve) => {
  const probe = createServer().once("error", () => resolve(false));
  probe.listen(8787, "127.0.0.1", () => probe.close(() => resolve(true)));
});
if (!free) {
  console.error("Something already runs on port 8787, maybe Rulark itself. Stop it first.");
  process.exit(1);
}

mkdirSync(DATA, { recursive: true, mode: 0o700 });
// The text of the spaces cannot be read without these, so they are made once.
if (!existsSync(SECRETS)) writeFileSync(SECRETS, `BETTER_AUTH_SECRET=${newToken()}\nRULARK_MASTER_KEY=${newToken()}\n`, { mode: 0o600 });

console.log("Starting Rulark...");
d1("migrations", "apply", "DB");
const token = newToken();
d1("execute", "DB", "--command", (await replaceLink(token)).join(";"));

// wrangler dev has no option that turns off its debugger, which lets any program on this machine into the Worker.
const worker = await unstable_startWorker({
  config: "wrangler.d1.jsonc",
  env: "local",
  envFiles: [SECRETS],
  dev: { inspector: false, persist: DATA, watch: false, logLevel: "error" },
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void worker.dispose().then(() => process.exit()));
await worker.ready;
console.log(`\nRulark is at ${URL}\n\nOpen this link to sign in. It works once:\n${URL}/sign-in/link?token=${token}\n`);
