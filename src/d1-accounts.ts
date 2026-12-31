// Deletes an account of a Rulark on Cloudflare (RULARK-218). No transaction holds D1 and the objects of several spaces, so each
// space forgets the person first and D1 goes last, with the link: a run that stops halfway is finished with the same link.
import { and, eq, notExists } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { type Accounts, checkDeletionLink, namesPerson, refuseHeldBack } from "./core/account-deletion";
import type { Db } from "./db/client";
import { inviteTokens, spaceMembers as directory, users, verifications } from "./db/shared-sqlite-schema";
import { inChunks } from "./db/sqlite-store";
import type { SpaceEnv } from "./space-object";

type SpaceStub = ReturnType<SpaceEnv["SPACE"]["getByName"]>;

export function d1Accounts(env: SpaceEnv, objectOf: (space: number) => SpaceStub): Accounts {
  const d1 = drizzle(env.DB);
  const db = d1 as unknown as Db;
  const standingIn: Accounts["standingIn"] = (space, userId) => objectOf(space).standing(userId);

  async function erased(token: string, userId: string): Promise<boolean> {
    await checkDeletionLink(db, token, userId);
    await refuseHeldBack(db, standingIn, userId);
    const [person] = await d1.select({ email: users.email }).from(users).where(eq(users.id, userId));
    if (!person) return false;
    const forget = (space: number) => objectOf(space).forget(userId, [person.email]);
    // One at a time, and before the others: a space whose other administrator left meanwhile stops it here.
    const own = await d1.select({ id: directory.spaceId }).from(directory).where(eq(directory.userId, userId));
    for (const { id } of own) if (!(await forget(id))) return false;
    // Only a space knows whom its invites went to. The rows here say which spaces may still keep an address (RULARK-222).
    const inviting = await d1.selectDistinct({ id: inviteTokens.spaceId }).from(inviteTokens);
    for (const some of inChunks(inviting)) await Promise.all(some.filter(({ id }) => !own.some((space) => space.id === id)).map(({ id }) => forget(id)));
    // Whoever joined a space with an invite meanwhile is in the directory before they are in the space, and keeps the account until it forgets them.
    const left = notExists(d1.select({ id: directory.spaceId }).from(directory).where(eq(directory.userId, userId)));
    const [, gone] = await d1.batch([
      d1.delete(verifications).where(and(namesPerson(userId), left)),
      // Sign-ins, sessions, agents and the invites they made go with the person.
      d1.delete(users).where(and(eq(users.id, userId), left)).returning({ id: users.id }),
    ]);
    return gone.length > 0;
  }

  return {
    standingIn,
    erase: async (token, userId, instance) => {
      if (instance) throw new Error("What the instance keeps about a person is not on D1 yet.");
      // Each turn asks again whether the link holds and what holds the person back.
      while (!(await erased(token, userId)));
    },
  };
}
