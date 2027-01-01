// The command of scripts/delete-space.ts on a Rulark on D1, which this file replaces at the switch (docs/slices/cloudflare-migration.md):
// npm run delete-space:d1 -- <id> "<name>" [environment]. It asks the published Worker, with the Cloudflare account that Wrangler uses.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getPlatformProxy, unstable_readConfig } from "wrangler";
import type { Operator } from "../src/entry/d1-worker";

const [id, name, environment] = process.argv.slice(2);
if (!id || !/^\d{1,9}$/.test(id) || !name) throw new Error('Run npm run delete-space:d1 -- <id> "<name>" [environment]');
const { name: service, account_id, compatibility_date } = unstable_readConfig({ config: "wrangler.d1.jsonc", env: environment });

// Wrangler takes a binding only from a file.
const directory = mkdtempSync(join(tmpdir(), "rulark-"));
try {
  const configPath = join(directory, "wrangler.json");
  writeFileSync(configPath, JSON.stringify({ name: "rulark-operator", account_id, compatibility_date, services: [{ binding: "OPERATOR", service, entrypoint: "Operator", remote: true }] }));
  const { env, dispose } = await getPlatformProxy<{ OPERATOR: Pick<Operator, "deleteSpace"> }>({ configPath, persist: false });
  try {
    if (!(await env.OPERATOR.deleteSpace(Number(id), name))) throw new Error(`No space has the id ${id} and the name ${name}. Nothing was deleted.`);
    console.log(`The space ${name} is deleted.`);
  } finally {
    await dispose();
  }
} finally {
  rmSync(directory, { recursive: true });
}
