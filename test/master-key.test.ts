import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Person } from "../src/core/reach";
import { reachOf } from "../src/core/spaces";
import { type Encryption, moveSpaceKeys, type SpaceDb } from "../src/core/texts";
import { spaces } from "../src/db/schema";
import { stepsIn } from "./core";
import { newSpace, withTestDb } from "./db";

const [former, next] = ["former-master-key-not-for-production", "next-master-key-not-for-production"];
const prefixes = ["MAIL", "CHAT"];
// The settings of each step of a replacement, as the Worker reads them.
const before: Encryption = { masterKey: former, sealing: true };
const both: Encryption = { masterKey: former, otherMasterKeys: [next], sealing: true };
const swapped: Encryption = { masterKey: next, otherMasterKeys: [former], sealing: true };
const after: Encryption = { masterKey: next, sealing: true };

describe("replacing the master key", () => {
  let db: SpaceDb;
  let close: () => Promise<void>;
  let people: Person[];
  let ids: number[];

  beforeEach(async () => {
    ({ db, close } = await withTestDb());
    const made = [await newSpace(db, "Acme", "ana"), await newSpace(db, "Globex", "bruno")];
    people = made.map((m) => m.person);
    ids = made.map((m) => m.id);
  });
  afterEach(() => close());

  const names = (who: Person, encryption: Encryption) => reachOf(db, who, "web", encryption).own((space) => space.overview()).then(({ records }) => records.map((r) => r.rule.id));
  const write = async (who: Person, prefix: string, encryption: Encryption) => {
    const space = stepsIn(reachOf(db, who, "web", encryption).own);
    await space.registerProduct({ name: prefix, prefix });
    await space.createRule({ product: prefix, area: "Sending", sentence: "A mail is sent." });
  };
  const storedKeys = () => db.select({ id: spaces.id, textKey: spaces.textKey }).from(spaces).orderBy(spaces.id);
  const open = async (encryption: Encryption) => {
    for (const [i, who] of people.entries()) expect(await names(who, encryption)).toEqual([`${prefixes[i]}-001`]);
  };

  it("keeps every space open through each step, also one that nobody opens while the keys move", async () => {
    for (const [i, who] of people.entries()) await write(who, prefixes[i]!, before);
    const backup = await storedKeys();

    await open(both);
    await open(before);
    expect(await storedKeys()).toEqual(backup);

    await open(swapped);
    await open(both);
    expect(await moveSpaceKeys(db, swapped)).toEqual({ moved: 2, left: 0, failures: [] });
    await open(both);

    await open(after);
    for (const { id, textKey } of backup) await db.update(spaces).set({ textKey }).where(eq(spaces.id, id));
    await open(before);
  });

  it("counts a space whose key neither master key opens, and moves the others", async () => {
    for (const [i, who] of people.entries()) await write(who, prefixes[i]!, before);
    await db.update(spaces).set({ textKey: " enc:1:AAAAAAAAAAAAAAAAAAAAAAAA" }).where(eq(spaces.id, ids[0]!));
    expect(await moveSpaceKeys(db, swapped)).toMatchObject({ moved: 1, left: 1, failures: [{ space: ids[0] }] });
  });
});
