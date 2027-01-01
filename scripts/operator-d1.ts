// Calls the Operator of a published Worker of wrangler.d1.jsonc, with the Cloudflare account that Wrangler uses.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getPlatformProxy, unstable_readConfig } from "wrangler";

export async function askOperator<Operator, T>(environment: string | undefined, ask: (operator: Operator) => Promise<T>): Promise<T> {
  const { name: service, account_id, compatibility_date } = unstable_readConfig({ config: "wrangler.d1.jsonc", env: environment });
  // Wrangler takes a binding only from a file.
  const directory = mkdtempSync(join(tmpdir(), "rulark-"));
  try {
    const configPath = join(directory, "wrangler.json");
    writeFileSync(configPath, JSON.stringify({ name: "rulark-operator", account_id, compatibility_date, services: [{ binding: "OPERATOR", service, entrypoint: "Operator", remote: true }] }));
    const { env, dispose } = await getPlatformProxy<{ OPERATOR: Operator }>({ configPath, persist: false });
    try {
      // The answer is a proxy that stops working with dispose, so the caller gets a copy.
      return JSON.parse(JSON.stringify((await ask(env.OPERATOR)) ?? null)) as T;
    } finally {
      await dispose();
    }
  } finally {
    rmSync(directory, { recursive: true });
  }
}
