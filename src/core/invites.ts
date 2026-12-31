import { hashOf, newToken } from "./tokens";
import { and, asc, desc, eq, gt, isNull, not } from "drizzle-orm";
import { atomically, type Db } from "../db/client";
import { fromNow, now } from "#store";
import { productMembers, productRoles, spaceInvites, spaceMembers, spaceRoles, spaces, users } from "../db/schema";
import { SpaceFrozen } from "./frozen";
import { type MemberLimit, type SpaceLimit, spaceFullText } from "./limits";
import { administer, includeInProducts, InvalidMember, loginOf } from "./members";
import { SpaceBlocked } from "./no-space";
import type { Role } from "./roles";
import type { Tx } from "./rules";

// An invite that a person can still join with, as the administrators see it. email is null when nobody asked Rulark to email it.
export interface OpenInvite {
  id: number;
  email: string | null;
  roles: Role[];
  // The products it gives access to, with those roles, by id; null for the whole space.
  productIds: number[] | null;
  invitedBy: string;
  madeAt: Date;
}

// What an invite link opens. member: the person who reads it is in the space already. complete: they have all that it gives.
export interface Invitation {
  space: string;
  // Whether it is for only some products of the space.
  partial: boolean;
  roles: Role[];
  invitedBy: string;
  member: boolean;
  complete: boolean;
  // Why they cannot join, when the space takes no more people.
  full: string | null;
}

export class InvalidInvite extends Error {}
export class SpaceFull extends InvalidMember {}

const NO_LONGER_VALID = "This invite is no longer valid. Ask the person who sent it for a new one.";
export const INVITE_DAYS = 7;
export const INVITES_A_DAY = 20;

const recent = () => gt(spaceInvites.madeAt, fromNow(-INVITE_DAYS * 86_400_000));
const open = () => and(isNull(spaceInvites.closedAt), recent());

export async function listInvites(db: Db, space: number): Promise<OpenInvite[]> {
  return db
    .select({ id: spaceInvites.id, email: spaceInvites.email, roles: spaceInvites.roles, productIds: spaceInvites.productIds, invitedBy: loginOf, madeAt: spaceInvites.madeAt })
    .from(spaceInvites)
    .innerJoin(users, eq(users.id, spaceInvites.invitedBy))
    .where(and(eq(spaceInvites.spaceId, space), open()))
    .orderBy(asc(spaceInvites.id));
}

// Returns the token of the link, which only this call has: the database keeps its hash.
export async function makeInvite(db: Db, space: number, input: { roles: Role[]; products: number[] | null; email: string | null; by: string }): Promise<{ token: string; space: string }> {
  const token = newToken();
  return administer(db, space, { by: input.by, action: "invite people", products: input.products }, async (tx, { name }) => {
    // One at a time per person, so that invites made at the same moment in several spaces all count.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, input.by)).for("no key update");
    const [oldest] = await tx
      .select({ madeAt: spaceInvites.madeAt })
      .from(spaceInvites)
      .where(and(eq(spaceInvites.invitedBy, input.by), gt(spaceInvites.madeAt, fromNow(-86_400_000))))
      .orderBy(desc(spaceInvites.madeAt))
      .offset(INVITES_A_DAY - 1)
      .limit(1);
    if (oldest) {
      const again = new Date(oldest.madeAt.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 16).replace("T", " ");
      throw new InvalidInvite(`You made ${INVITES_A_DAY} invites in the last 24 hours, and that is the limit. You can invite again after ${again} UTC.`);
    }
    // Nobody can join with these, and the limit no longer counts them, so Rulark does not keep the emails.
    await tx.delete(spaceInvites).where(not(recent()));
    await tx.insert(spaceInvites).values({ spaceId: space, tokenHash: await hashOf(token), roles: input.roles, productIds: input.products, email: input.email, invitedBy: input.by });
    return { token, space: name };
  });
}

export async function cancelInvite(db: Db, space: number, input: { invite: number; by: string }): Promise<void> {
  const [invite] = await db.select({ products: spaceInvites.productIds }).from(spaceInvites).where(and(eq(spaceInvites.id, input.invite), eq(spaceInvites.spaceId, space)));
  await administer(db, space, { by: input.by, action: "cancel an invite", products: invite?.products }, async (tx) => {
    const cancelled = await close(tx, and(eq(spaceInvites.id, input.invite), eq(spaceInvites.spaceId, space)));
    if (!cancelled) throw new InvalidInvite("This invite is not open. Someone may have joined with it or cancelled it.");
  });
}

export async function readInvitation(db: Db, token: string, userId: string, memberLimit?: MemberLimit): Promise<Invitation> {
  const found = await findInvite(db, token, userId);
  const full = found.complete ? null : await whyFull(db, found.spaceId, userId, memberLimit?.(found.spaceId));
  return { space: found.space, partial: found.productIds !== null, roles: found.roles, invitedBy: found.invitedBy, member: found.member, complete: found.complete, full };
}

// Puts the person in the space or the products of the invite, with its roles, besides what they had. Returns the name of the space.
export async function acceptInvite(db: Db, token: string, userId: string, memberLimit?: MemberLimit): Promise<string> {
  return atomically(db, async (tx) => {
    const { id, space, spaceId, roles, productIds, invitedBy, complete } = await findInvite(tx, token, userId);
    // An invite with nothing new for the person stays open.
    if (complete) return space;
    // The space first and then the invite, as every change to its members does, or the two could wait for each other. The lock
    // also waits for a deletion being scheduled. With a limit, those who join the space take turns, so that two cannot both
    // take the last place.
    const limit = memberLimit?.(spaceId);
    const [locked] = await tx.select({ deletesAt: spaces.deletesAt, blockedAt: spaces.blockedAt }).from(spaces).where(eq(spaces.id, spaceId)).for(limit === undefined || limit.most === null ? "share" : "no key update");
    if (locked?.blockedAt) throw new SpaceBlocked(space);
    if (locked?.deletesAt) throw new SpaceFrozen(locked.deletesAt);
    const full = await whyFull(tx, spaceId, userId, limit);
    if (full) throw new SpaceFull(full);
    // Of two who join with it at the same moment, the second one waits here and then finds it closed: refused, unless it is the same person.
    if (!(await close(tx, eq(spaceInvites.id, id)))) return (await findInvite(tx, token, userId)).space;
    const joining = tx.insert(spaceMembers).values({ spaceId, userId, whole: productIds === null });
    if (productIds !== null) {
      await joining.onConflictDoNothing();
      await includeInProducts(tx, { space: spaceId, userId, products: productIds, roles, givenBy: invitedBy });
      return space;
    }
    await joining.onConflictDoUpdate({ target: [spaceMembers.spaceId, spaceMembers.userId], set: { whole: true } });
    if (roles.length > 0) await tx.insert(spaceRoles).values(roles.map((role) => ({ spaceId, userId, role, givenBy: invitedBy }))).onConflictDoNothing();
    return space;
  });
}

// Someone who is in the space already takes no new place.
async function whyFull(q: Db | Tx, space: number, userId: string, limit: SpaceLimit | undefined): Promise<string | null> {
  if (limit === undefined || limit.most === null) return null;
  const members = await q.select({ userId: spaceMembers.userId }).from(spaceMembers).where(eq(spaceMembers.spaceId, space));
  return members.length >= limit.most && !members.some((m) => m.userId === userId) ? spaceFullText(limit) : null;
}

// A closed invite still answers to who has all that it gave, so that sending the form twice does not look like a failure.
async function findInvite(q: Db | Tx, token: string, userId: string) {
  const { productIds, spaceId } = spaceInvites;
  const [invite] = await q
    .select({ id: spaceInvites.id, spaceId, space: spaces.name, blockedAt: spaces.blockedAt, roles: spaceInvites.roles, productIds, invitedBy: loginOf, closedAt: spaceInvites.closedAt, memberId: spaceMembers.userId, whole: spaceMembers.whole })
    .from(spaceInvites)
    .innerJoin(spaces, eq(spaces.id, spaceInvites.spaceId))
    .innerJoin(users, eq(users.id, spaceInvites.invitedBy))
    .leftJoin(spaceMembers, and(eq(spaceMembers.spaceId, spaceInvites.spaceId), eq(spaceMembers.userId, userId)))
    .where(and(eq(spaceInvites.tokenHash, await hashOf(token)), recent()));
  const found = invite && { ...invite, member: invite.memberId !== null, complete: await hasAll(q, userId, invite) };
  if (!found || (found.closedAt && !found.complete)) throw new InvalidInvite(NO_LONGER_VALID);
  if (found.blockedAt) throw new SpaceBlocked(found.space);
  return found;
}

// Whether the person has all that the invite gives.
async function hasAll(q: Db | Tx, userId: string, { spaceId, productIds, roles, whole }: { spaceId: number; productIds: number[] | null; roles: Role[]; whole: boolean | null }): Promise<boolean> {
  if (productIds === null) {
    if (!whole) return false;
    const own = await q.select({ role: spaceRoles.role }).from(spaceRoles).where(and(eq(spaceRoles.spaceId, spaceId), eq(spaceRoles.userId, userId)));
    return roles.every((role) => own.some((r) => r.role === role));
  }
  const rows = await q
    .select({ id: productMembers.productId, role: productRoles.role })
    .from(productMembers)
    .leftJoin(productRoles, and(eq(productRoles.spaceId, productMembers.spaceId), eq(productRoles.userId, productMembers.userId), eq(productRoles.productId, productMembers.productId)))
    .where(and(eq(productMembers.spaceId, spaceId), eq(productMembers.userId, userId)));
  return productIds.every((id) => {
    const own = rows.filter((r) => r.id === id);
    return own.length > 0 && roles.every((role) => own.some((r) => r.role === role));
  });
}

// Closes the open invites among these, and forgets the emails they went to. Says whether there was any.
async function close(tx: Tx, which: ReturnType<typeof and>): Promise<boolean> {
  const closed = await tx.update(spaceInvites).set({ closedAt: now(), email: null }).where(and(which, open())).returning({ id: spaceInvites.id });
  return closed.length > 0;
}

