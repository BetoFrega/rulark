// The Worker of Rulark Cloud on D1 and one Durable Object per space (ADR 0010). Nothing publishes it before the switch
// (docs/slices/cloudflare-migration.md).
import { encryptionConfig } from "../entry/worker";
import { type D1Env, openD1 } from "../entry/d1-worker";
import { SpaceObject, type SpaceSettings } from "../space-object";
import { account } from "./account";
import { type CloudEnv, createCloudWorker, memberLimit } from "./worker";

export { Operator } from "../entry/d1-worker";
export { PersonLimit } from "../entry/person-limit";

export class Space extends SpaceObject {
  protected settings(): SpaceSettings {
    const env = this.env as D1Env & CloudEnv;
    return { encryption: encryptionConfig(env), memberLimit: memberLimit(env.SPACE_MEMBER_LIMITS), instance: account };
  }
}

export default createCloudWorker(openD1);
