import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import { atomically, type Db } from "../db/client";
import { spaceInvites, spaceMembers, spaceRoles, spaces, users } from "../db/schema";
import { administer, loginOf } from "./members";
import type { Role } from "./roles";
import type { Tx } from "./rules";

// An invite that a person can still join with, as the administrators see it. email is null when nobody asked Rulark to email it.
export interface OpenInvite {
  id: number;
  email: string | null;
  roles: Role[];
  invitedBy: string;
  madeAt: Date;
}

// What an invite link opens. member: the person who reads it is in the space already, and roles holds only those the link would add.
export interface Invitation {
  space: string;
  roles: Role[];
  invitedBy: string;
  member: boolean;
}

export class InvalidInvite extends Error {}

const NO_LONGER_VALID = "This invite is no longer valid. Ask the person who sent it for a new one.";
export const INVITE_DAYS = 7;
export const INVITES_A_DAY = 20;

const recent = sql`${spaceInvites.madeAt} > now() - make_interval(days => ${INVITE_DAYS})`;
const open = and(isNull(spaceInvites.closedAt), recent);

export async function listInvites(db: Db, space: number): Promise<OpenInvite[]> {
  return db
    .select({ id: spaceInvites.id, email: spaceInvites.email, roles: spaceInvites.roles, invitedBy: loginOf, madeAt: spaceInvites.madeAt })
    .from(spaceInvites)
    .innerJoin(users, eq(users.id, spaceInvites.invitedBy))
    .where(and(eq(spaceInvites.spaceId, space), open))
    .orderBy(asc(spaceInvites.id));
}

// Returns the token of the link, which only this call has: the database keeps its hash.
export async function makeInvite(db: Db, space: number, input: { roles: Role[]; email: string | null; by: string }): Promise<{ token: string; space: string }> {
  // Hexadecimal, because Cloudflare's logs hide a long hexadecimal value in an address (OBSERVABILITY.md §4).
  const token = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex");
  return administer(db, space, { by: input.by, action: "invite people" }, async (tx, { name }) => {
    // One at a time per person, so that invites made at the same moment in several spaces all count.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, input.by)).for("no key update");
    const [oldest] = await tx
      .select({ madeAt: spaceInvites.madeAt })
      .from(spaceInvites)
      .where(and(eq(spaceInvites.invitedBy, input.by), sql`${spaceInvites.madeAt} > now() - interval '24 hours'`))
      .orderBy(desc(spaceInvites.madeAt))
      .offset(INVITES_A_DAY - 1)
      .limit(1);
    if (oldest) {
      const again = new Date(oldest.madeAt.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 16).replace("T", " ");
      throw new InvalidInvite(`You made ${INVITES_A_DAY} invites in the last 24 hours, and that is the limit. You can invite again after ${again} UTC.`);
    }
    // Nobody can join with these, and the limit no longer counts them, so Rulark does not keep the emails.
    await tx.delete(spaceInvites).where(sql`not ${recent}`);
    await tx.insert(spaceInvites).values({ spaceId: space, tokenHash: await hashOf(token), roles: input.roles, email: input.email, invitedBy: input.by });
    return { token, space: name };
  });
}

export async function cancelInvite(db: Db, space: number, input: { invite: number; by: string }): Promise<void> {
  await administer(db, space, { by: input.by, action: "cancel an invite" }, async (tx) => {
    const cancelled = await close(tx, and(eq(spaceInvites.id, input.invite), eq(spaceInvites.spaceId, space)));
    if (!cancelled) throw new InvalidInvite("This invite is not open. Someone may have joined with it or cancelled it.");
  });
}

export async function readInvitation(db: Db, token: string, userId: string): Promise<Invitation> {
  const found = await findInvite(db, token, userId);
  const gives = found.closedAt ? [] : found.member ? await rolesLacked(db, found.spaceId, userId, found.roles) : found.roles;
  return { space: found.space, roles: gives, invitedBy: found.invitedBy, member: found.member };
}

// Puts the person in the space of the invite, and adds its roles to the ones they have there. Returns the name of the space.
export async function acceptInvite(db: Db, token: string, userId: string): Promise<string> {
  return atomically(db, async (tx) => {
    const { id, space, spaceId, roles, invitedBy, closedAt } = await findInvite(tx, token, userId);
    // The space first and then the invite, as every change to its members does, or the two could wait for each other.
    await tx.select({ id: spaces.id }).from(spaces).where(eq(spaces.id, spaceId)).for("key share");
    const joined = (await tx.insert(spaceMembers).values({ spaceId, userId }).onConflictDoNothing().returning({ userId: spaceMembers.userId })).length > 0;
    const added = await rolesLacked(tx, spaceId, userId, roles);
    // An invite with nothing for a member stays open.
    if (!joined && (closedAt || added.length === 0)) return space;
    // Of two who accept it at the same moment, the second one waits here and then finds it closed. That one is refused, unless it is
    // the same member sending the form twice, who has the roles by now.
    if (!(await close(tx, eq(spaceInvites.id, id)))) {
      if (joined || (await rolesLacked(tx, spaceId, userId, roles)).length > 0) throw new InvalidInvite(NO_LONGER_VALID);
      return space;
    }
    if (added.length > 0) await tx.insert(spaceRoles).values(added.map((role) => ({ spaceId, userId, role, givenBy: invitedBy }))).onConflictDoNothing();
    return space;
  });
}

async function rolesLacked(q: Db | Tx, space: number, userId: string, roles: Role[]): Promise<Role[]> {
  const own = await q.select({ role: spaceRoles.role }).from(spaceRoles).where(and(eq(spaceRoles.spaceId, space), eq(spaceRoles.userId, userId)));
  return roles.filter((role) => !own.some((o) => o.role === role));
}

// A closed invite still answers to who is in its space, so that sending the form twice does not look like a failure.
async function findInvite(q: Db | Tx, token: string, userId: string) {
  const [found] = await q
    .select({ id: spaceInvites.id, spaceId: spaceInvites.spaceId, space: spaces.name, roles: spaceInvites.roles, invitedBy: loginOf, closedAt: spaceInvites.closedAt, member: sql<boolean>`${spaceMembers.userId} is not null` })
    .from(spaceInvites)
    .innerJoin(spaces, eq(spaces.id, spaceInvites.spaceId))
    .innerJoin(users, eq(users.id, spaceInvites.invitedBy))
    .leftJoin(spaceMembers, and(eq(spaceMembers.spaceId, spaceInvites.spaceId), eq(spaceMembers.userId, userId)))
    .where(and(eq(spaceInvites.tokenHash, await hashOf(token)), recent));
  if (!found || (found.closedAt && !found.member)) throw new InvalidInvite(NO_LONGER_VALID);
  return found;
}

// Closes the open invites among these, and forgets the emails they went to. Says whether there was any.
async function close(tx: Tx, which: ReturnType<typeof and>): Promise<boolean> {
  const closed = await tx.update(spaceInvites).set({ closedAt: sql`now()`, email: null }).where(and(which, open)).returning({ id: spaceInvites.id });
  return closed.length > 0;
}

async function hashOf(token: string): Promise<string> {
  return Buffer.from(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))).toString("hex");
}
