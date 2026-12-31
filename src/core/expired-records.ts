import { and, isNotNull, lte, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { sessions, spaceInvites, verifications } from "../db/schema";
import type { InstanceData } from "./account";
import { INVITE_DAYS } from "./invites";

// Erases what has expired (RULARK-222): sign-in sessions, email confirmations and the address of an invite. An invite that
// was accepted or canceled lost its address then, and its row stays for the limit on new invites.
export async function eraseExpiredRecords(db: Db, instance?: InstanceData, now = new Date()): Promise<void> {
  await db.delete(sessions).where(lte(sessions.expiresAt, now));
  await db.delete(verifications).where(lte(verifications.expiresAt, now));
  await db
    .update(spaceInvites)
    .set({ email: null })
    .where(and(isNotNull(spaceInvites.email), lte(spaceInvites.madeAt, sql`${now.toISOString()}::timestamptz - make_interval(days => ${INVITE_DAYS})`)));
  await instance?.expire(db, now);
}
