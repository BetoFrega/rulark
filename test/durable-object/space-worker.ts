import type { SpaceSettings } from "../../src/space-object";
import { SpaceObject } from "../../src/space-object";

// The space object as an entry of Rulark exports it.
export class Space extends SpaceObject {
  protected settings = (): SpaceSettings => ({ encryption: { masterKey: "test-master-key-not-for-production", sealing: true }, memberLimit: () => ({ most: 3, more: "" }) });
}

export default { fetch: () => new Response(null, { status: 404 }) };
