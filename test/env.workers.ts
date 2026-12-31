import { env } from "cloudflare:workers";
// Types resolve to the non-Workers stub of pg-cloudflare; the runtime gets the real class.
// @ts-expect-error CloudflareSocket only exists under the "workerd" export condition.
import { CloudflareSocket as WorkersSocket } from "pg-cloudflare";

const CloudflareSocket = WorkersSocket as new (ssl: boolean) => { _listen(): Promise<void> };
import type { ClientConfig } from "pg";
import type { PersonLimitNamespace } from "../src/entry/person-limit";

export const personLimits = (env as unknown as { PERSON_LIMIT: PersonLimitNamespace }).PERSON_LIMIT;

export function databaseUrl(): string {
  return (env as unknown as { HYPERDRIVE: { connectionString: string } }).HYPERDRIVE.connectionString;
}

// pg-cloudflare 1.4.1 keeps reading after pg closes the socket, and that read rejects
// with "This socket has been closed." Only that rejection is dropped; any other read
// error still fails the test run. Remove this class when deleting it no longer makes
// the workers project report that rejection.
class TestSocket extends CloudflareSocket {
  async _listen(): Promise<void> {
    try {
      await super._listen();
    } catch (error) {
      if (!(error instanceof TypeError && error.message === "This socket has been closed.")) throw error;
    }
  }
}

// pg picks its Workers socket through a require() that Vitest resolves without the
// "workerd" export condition (wrangler's bundler applies it). Hand pg the socket directly.
// Remove the stream option when the workers project passes without it.
export function clientConfig(): ClientConfig {
  return { connectionString: databaseUrl(), stream: () => new TestSocket(false) as never };
}
