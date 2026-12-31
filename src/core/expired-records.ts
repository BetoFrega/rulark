import { lte } from "drizzle-orm";
import type { Db } from "../db/client";
import { sessions, verifications } from "#shared-tables";
import type { InstanceData } from "./account";
import { eraseUnauthorizedClients, forgetIdleAgents } from "./agents";
import { eraseInviteAddresses, INVITE_DAYS } from "./invites";

// Erases what has expired (RULARK-222): sign-in sessions, email confirmations and the address of an invite. An invite that
// was accepted or canceled lost its address then, and its row stays for the limit on new invites. Also cancels the
// permissions of idle agents and erases the registrations nobody authorized (src/core/agents.ts).
// eraseAddresses: erases those of every space.
export async function eraseExpiredRecords(db: Db, instance?: InstanceData, now = new Date(), eraseAddresses = (madeBy: Date): Promise<void> => eraseInviteAddresses(db, madeBy)): Promise<void> {
  await db.delete(sessions).where(lte(sessions.expiresAt, now));
  await db.delete(verifications).where(lte(verifications.expiresAt, now));
  // Neither of the two keeps the other from running.
  try {
    await instance?.expire(db, now);
  } finally {
    await eraseAddresses(new Date(now.getTime() - INVITE_DAYS * 86_400_000));
  }
  // Last, so a failure here leaves the erasures above done.
  await forgetIdleAgents(db, now);
  await eraseUnauthorizedClients(db, now);
}
