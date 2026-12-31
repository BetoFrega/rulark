// The Worker of a Rulark that keeps everything on Cloudflare: D1 and one Durable Object per space (ADR 0010). No Rulark runs it
// before the switch (docs/slices/cloudflare-migration.md).
import { drizzle } from "drizzle-orm/d1";
import { authDatabase } from "../auth";
import { d1ReachesOf, eraseAddressesInObjects, eraseInItsObject, saveEvidenceInD1 } from "../d1-spaces";
import type { Db } from "../db/client";
import * as shared from "../db/shared-sqlite-schema";
import { type SpaceEnv, SpaceObject, type SpaceSettings } from "../space-object";
import { createWorker, type Database, encryptionConfig, type Env } from "./worker";

export { PersonLimit } from "./person-limit";

export type D1Env = Env & SpaceEnv;

export class Space extends SpaceObject {
  protected settings(): SpaceSettings {
    return { encryption: encryptionConfig(this.env as D1Env) };
  }
}

async function openD1(env: Env): Promise<Database> {
  const spaces = env as D1Env;
  const db = drizzle(spaces.DB, { schema: shared });
  return {
    db: db as unknown as Db,
    store: { auth: authDatabase(db, "sqlite", shared), reachesOf: (person, among) => d1ReachesOf(spaces, person, among), saveEvidence: saveEvidenceInD1(spaces) },
    eraseSpace: eraseInItsObject(spaces),
    eraseAddresses: eraseAddressesInObjects(spaces),
    close: async () => {},
  };
}

export default createWorker(undefined, undefined, openD1);
