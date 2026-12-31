import { and, eq, gt, inArray, isNotNull, isNull, lte, not } from "drizzle-orm";
import type { Db } from "../db/client";
import { fromNow, now } from "#store";
import { spaceDeletionLinks, spaces, users } from "#shared-tables";
import { addressOf, type InstanceData } from "./account";
import { eraseSpace } from "./erase-space";
import { hashOf, newToken } from "./tokens";
import { loginOf } from "#members";
import { administer, InvalidMember } from "./members";

// An administrator asks to delete a space and confirms by email. The space is then frozen for FROZEN_DAYS, and erased after them.
export const FROZEN_DAYS = 7;
export const LINK_HOURS = 1;

// schedule: freezes the space. now: erases a frozen space without waiting.
export type LinkKind = "schedule" | "now";

export interface DeletionLink {
  space: number;
  name: string;
  kind: LinkKind;
}

export interface Confirmed extends DeletionLink {
  // When a scheduled space will be erased; null when it is erased already, or about to be by the next run.
  deletesAt: Date | null;
  // Where to say that the deletion was scheduled: everyone who administers the space.
  administrators: string[];
  // Why the space that was to be erased at once still waits for the next run.
  failure?: unknown;
}

export const NO_LONGER_VALID = "This link is no longer valid. It works once, for one hour, and only for the person who asked for it. Ask again from the space's page.";
const recent = () => gt(spaceDeletionLinks.madeAt, fromNow(-LINK_HOURS * 3_600_000));

// Returns the token of the link and where to send it: the email of who asks.
export async function askDeletion(db: Db, space: number, input: { kind: LinkKind; by: string; typedName?: string }, instance?: InstanceData): Promise<{ token: string; name: string; email: string }> {
  const token = newToken();
  return administer(db, space, { by: input.by, action: "delete the space", evenFrozen: true }, async (_tx, { name, deletesAt }, { shared }) => {
    if (input.kind === "schedule" && deletesAt) throw new InvalidMember("The deletion of this space is scheduled already.");
    if (input.kind === "now") {
      if (!deletesAt) throw new InvalidMember("The deletion of this space is not scheduled.");
      if (input.typedName?.trim().normalize("NFC") !== name) throw new InvalidMember(`Nothing was sent: type ${name}, the name of the space, to delete it now.`);
    }
    await shared.delete(spaceDeletionLinks).where(not(recent()));
    await shared.insert(spaceDeletionLinks).values({ tokenHash: await hashOf(token), spaceId: space, userId: input.by, kind: input.kind });
    const [asker] = await shared.select({ email: users.email, githubId: users.githubId }).from(users).where(eq(users.id, input.by));
    return { token, name, email: await addressOf(shared, asker!, instance) };
  });
}

export async function readDeletionLink(db: Db, token: string, userId: string): Promise<DeletionLink> {
  const [found] = await db
    .select({ space: spaceDeletionLinks.spaceId, name: spaces.name, kind: spaceDeletionLinks.kind })
    .from(spaceDeletionLinks)
    .innerJoin(spaces, eq(spaces.id, spaceDeletionLinks.spaceId))
    .where(and(eq(spaceDeletionLinks.tokenHash, await hashOf(token)), eq(spaceDeletionLinks.userId, userId), recent()));
  if (!found) throw new InvalidMember(NO_LONGER_VALID);
  return found;
}

// Uses the link up and does what it was made for. Deleting now only makes the space due: eraseSpace then erases it.
export async function confirmDeletion(db: Db, token: string, userId: string, instance?: InstanceData): Promise<Confirmed> {
  const link = await readDeletionLink(db, token, userId);
  return administer(db, link.space, { by: userId, action: "delete the space", evenFrozen: true }, async (_tx, { members, deletesAt }, { shared }) => {
    // Read before anything is written: a write to D1 stays when a later step fails, and a frozen space whose administrators were
    // not told must not exist.
    const administrators = members.filter((m) => m.roles.some((r) => r.role === "administers")).map((m) => m.userId);
    const told = await shared.select({ email: users.email, githubId: users.githubId }).from(users).where(inArray(users.id, administrators));
    const emails: string[] = [];
    for (const administrator of told) emails.push(await addressOf(shared, administrator, instance));
    const used = await shared.delete(spaceDeletionLinks).where(and(eq(spaceDeletionLinks.tokenHash, await hashOf(token)), recent())).returning({ kind: spaceDeletionLinks.kind });
    // A link to delete now does nothing once the deletion was cancelled.
    if (used.length === 0 || (link.kind === "now" && !deletesAt) || (link.kind === "schedule" && deletesAt)) throw new InvalidMember(NO_LONGER_VALID);
    const [scheduled] = await shared
      .update(spaces)
      .set({ deletesAt: link.kind === "now" ? now() : fromNow(FROZEN_DAYS * 86_400_000), deletionCanceledBy: null, deletionCanceledAt: null })
      .where(eq(spaces.id, link.space))
      .returning({ deletesAt: spaces.deletesAt });
    return { ...link, deletesAt: link.kind === "now" ? null : scheduled!.deletesAt, administrators: emails };
  });
}

export async function cancelDeletion(db: Db, space: number, by: string): Promise<void> {
  await administer(db, space, { by, action: "cancel the deletion of the space", evenFrozen: true }, async (_tx, { deletesAt }, { shared }) => {
    if (!deletesAt) throw new InvalidMember("The deletion of this space is not scheduled.");
    const [who] = await shared.select({ login: loginOf }).from(users).where(eq(users.id, by));
    await shared.delete(spaceDeletionLinks).where(eq(spaceDeletionLinks.spaceId, space));
    await shared.update(spaces).set({ deletesAt: null, deletionCanceledBy: who!.login, deletionCanceledAt: now() }).where(eq(spaces.id, space));
  });
}

// Erases every space whose deletion is due, and the links that expired, which name who asked. A space that fails stays
// frozen and due, so the next run tries it again. A blocked space waits: its members cannot cancel while the block holds.
// erase: erases one of them.
export async function eraseDueSpaces(db: Db, erase = (space: number): Promise<void> => eraseSpace(db, space)): Promise<{ erased: number[]; failures: { space: number; error: unknown }[] }> {
  const due = await db.select({ id: spaces.id }).from(spaces).where(and(isNotNull(spaces.deletesAt), isNull(spaces.blockedAt), lte(spaces.deletesAt, now())));
  const erased: number[] = [];
  const failures: { space: number; error: unknown }[] = [];
  await db.delete(spaceDeletionLinks).where(not(recent()));
  for (const { id } of due) {
    try {
      await erase(id);
      erased.push(id);
    } catch (error) {
      failures.push({ space: id, error });
    }
  }
  return { erased, failures };
}
