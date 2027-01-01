// npm run local: starts Rulark on this machine and shows the link that signs its person in (RULARK-302, RULARK-305).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { unstable_startWorker } from "wrangler";
import { replaceLink } from "../src/core/local-link";
import { newToken } from "../src/core/tokens";
import { localFront } from "../src/entry/node-local-front";
import { HOST } from "../src/entry/local-host";

const DATA = ".rulark-local";
const SECRETS = `${DATA}/secrets.env`;
const PORT = 8787;
// Not localhost, which a browser may take to another program that listens on ::1.
const URL = `http://${HOST}:${PORT}`;
const here = ["--config", "wrangler.d1.jsonc", "--env", "local", "--persist-to", DATA];
process.env.WRANGLER_SEND_METRICS = "false";
// Wrangler's page for the local data writes to it without a sign-in, so any program on this machine could approve a Rule.
process.env.X_LOCAL_EXPLORER = "false";
// What it prints is shown only when it fails.
const d1 = (...args: string[]) => execFileSync("wrangler", ["d1", ...args, "--local", ...here], { stdio: "pipe" });

// First, because another start would replace the link of the Rulark that is running.
const behind: { port?: number } = {};
const frontToken = newToken();
const front = localFront(() => behind.port, frontToken);
await new Promise<void>((resolve) => {
  front.once("error", () => {
    console.error(`Something already runs on port ${PORT}, maybe Rulark itself. Stop it first.`);
    process.exit(1);
  });
  front.listen(PORT, HOST, resolve);
});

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
  bindings: { FRONT_TOKEN: { type: "plain_text", value: frontToken } },
  dev: { server: { hostname: HOST, port: 0 }, inspector: false, persist: DATA, watch: false, logLevel: "error" },
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void worker.dispose().then(() => process.exit()));
await worker.ready;
const { port } = await worker.url;
behind.port = Number(port);

// Wrangler does not run the cron triggers of a local Worker. What fails inside the run, the Worker logs.
const erase = async () => {
  try {
    const { ok, status } = await fetch(`http://${HOST}:${port}/cdn-cgi/local/scheduled`);
    if (!ok) console.error(`The daily erasure answered ${status}.`);
  } catch (error) {
    console.error("The daily erasure failed.", error);
  }
};
await erase();
// Every hour, because a timer of a day stops counting while the machine sleeps.
setInterval(erase, 3_600_000);

console.log(`\nRulark is at ${URL}\n\nOpen this link to sign in. It works once:\n${URL}/sign-in/link?token=${token}\n`);
