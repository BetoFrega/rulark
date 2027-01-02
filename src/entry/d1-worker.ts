// The Worker of a Rulark that keeps everything on Cloudflare: D1 and one Durable Object per space (ADR 0010). Rulark Cloud adds to it
// (src/cloud/d1-worker.ts), and a hosted Rulark still runs on src/entry/worker.ts.
import { WorkerEntrypoint } from "cloudflare:workers";
import { d1Store, eraseAddressesInObjects, eraseInItsObject, eraseNow } from "../d1-spaces";
import { firstAskOf } from "../web/first-ask";
import { type SpaceEnv, SpaceObject, type SpaceSettings } from "../space-object";
import { createWorker, type Database, encryptionConfig, type Env } from "./worker";

export { PersonLimit } from "./person-limit";

export type D1Env = Env & SpaceEnv;

export class Space extends SpaceObject {
  protected settings(): SpaceSettings {
    return { encryption: encryptionConfig(this.env as D1Env) };
  }
}

// What the operator's commands ask of the published Worker, because Wrangler reaches no object by itself. It has no address: only
// who can publish Workers in the same Cloudflare account calls it (scripts/delete-space-d1.ts).
export class Operator extends WorkerEntrypoint<D1Env> {
  deleteSpace(id: number, name: string): Promise<boolean> {
    return eraseNow(this.env, id, name);
  }
}

export async function openD1(env: Env, request?: Request): Promise<Database> {
  const spaces = env as D1Env;
  return { ...d1Store(spaces, request && firstAskOf(request), request?.method !== "GET"), eraseSpace: eraseInItsObject(spaces), eraseAddresses: eraseAddressesInObjects(spaces), close: async () => {} };
}

export default createWorker(undefined, undefined, openD1);
