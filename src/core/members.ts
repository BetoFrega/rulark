import { and, asc, eq, isNull, notInArray, sql } from "drizzle-orm";
import { atomically, type Db } from "../db/client";
import { spaceInvites, spaceMembers, spaceRoles, spaces, users } from "../db/schema";
import { missingRoleText, MissingRole, type Role } from "./roles";
import type { Tx } from "./rules";

export interface GivenRole {
  role: Role;
  // Null for a role from before Rulark had roles, when every member could do everything.
  givenBy: string | null;
  givenAt: Date;
}

export interface SpaceMember {
  userId: string;
  login: string;
  roles: GivenRole[];
}

export class InvalidMember extends Error {}

export const loginOf = sql<string>`coalesce(${users.githubLogin}, ${users.name})`;

export async function listMembers(q: Db | Tx, space: number): Promise<SpaceMember[]> {
  const rows = await q
    .select({ userId: users.id, login: loginOf, role: { role: spaceRoles.role, givenBy: spaceRoles.givenBy, givenAt: spaceRoles.givenAt } })
    .from(spaceMembers)
    .innerJoin(users, eq(users.id, spaceMembers.userId))
    .leftJoin(spaceRoles, and(eq(spaceRoles.spaceId, spaceMembers.spaceId), eq(spaceRoles.userId, spaceMembers.userId)))
    .where(eq(spaceMembers.spaceId, space))
    .orderBy(asc(sql`lower(${loginOf})`), asc(users.id));
  return [...Map.groupBy(rows, (r) => r.userId).values()].map((own) => ({ userId: own[0]!.userId, login: own[0]!.login, roles: own.flatMap((r) => r.role ?? []) }));
}

const administers = (m: SpaceMember) => m.roles.some((r) => r.role === "administers");

// A space during a change to its members, invites or roles.
interface LockedSpace {
  name: string;
  members: SpaceMember[];
}

// These changes run one at a time in a space, so two administrators cannot remove each other.
async function changeSpace<T>(db: Db, space: number, work: (tx: Tx, locked: LockedSpace) => Promise<T>): Promise<T> {
  return atomically(db, async (tx) => {
    const [locked] = await tx.select({ name: spaces.name }).from(spaces).where(eq(spaces.id, space)).for("update");
    return work(tx, { name: locked!.name, members: await listMembers(tx, space) });
  });
}

// Runs a change that only a person who administers the space can make.
// by: the user id of who asks, or null on the Node entries, where nobody signs in.
export async function administer<T>(db: Db, space: number, { by, action }: { by: string | null; action: string }, work: (tx: Tx, locked: LockedSpace) => Promise<T>): Promise<T> {
  return changeSpace(db, space, async (tx, locked) => {
    if (by !== null && !locked.members.some((m) => m.userId === by && administers(m))) throw new MissingRole(missingRoleText(["administers"], action));
    return work(tx, locked);
  });
}

// Leaves the member with exactly these roles. A role they keep still says who gave it first, and when.
// shown: the roles on the page the person acted from, so a change someone else made meanwhile is not undone unseen.
export async function setRoles(db: Db, space: number, input: { member: string; roles: Role[]; shown: Role[]; by: { login: string; userId: string | null } }): Promise<void> {
  await administer(db, space, { by: input.by.userId, action: "change roles" }, async (tx, { members }) => {
    const member = findMember(members, input.member);
    const current = member.roles.map((r) => r.role);
    if (current.length !== input.shown.length || !current.every((r) => input.shown.includes(r))) {
      throw new InvalidMember(`Nothing was changed: the roles of ${member.login} changed after you opened this page. Check them, then save again.`);
    }
    if (!input.roles.includes("administers") && isLastAdministrator(member, members)) throw new InvalidMember(lastAdministratorText(member));
    if (!input.roles.includes("administers")) await closeInvitesOf(tx, space, member);
    const own = and(eq(spaceRoles.spaceId, space), eq(spaceRoles.userId, member.userId));
    await tx.delete(spaceRoles).where(and(own, notInArray(spaceRoles.role, input.roles)));
    if (input.roles.length > 0) {
      await tx.insert(spaceRoles).values(input.roles.map((role) => ({ spaceId: space, userId: member.userId, role, givenBy: input.by.login }))).onConflictDoNothing();
    }
  });
}

// Takes a person out of the space. What they did there keeps their login. Returns that login.
export async function removeMember(db: Db, space: number, input: { member: string; by: string }): Promise<string> {
  return administer(db, space, { by: input.by, action: "remove a person" }, async (tx, { members }) => {
    const member = findMember(members, input.member);
    if (isLastAdministrator(member, members)) throw new InvalidMember(lastAdministratorText(member));
    await deleteMember(tx, space, member);
    return member.login;
  });
}

// Returns the name of the space that the person left.
export async function leaveSpace(db: Db, space: number, person: string): Promise<string> {
  return changeSpace(db, space, async (tx, { name, members }) => {
    const member = findMember(members, person);
    if (isLastAdministrator(member, members)) {
      throw new InvalidMember("You did not leave: nobody else has the Administers role. Make someone else an administrator first, or delete the space.");
    }
    await deleteMember(tx, space, member);
    return name;
  });
}

function findMember(members: SpaceMember[], userId: string): SpaceMember {
  const member = members.find((m) => m.userId === userId);
  if (!member) throw new InvalidMember("This person is not a member of the space.");
  return member;
}

function isLastAdministrator(member: SpaceMember, members: SpaceMember[]): boolean {
  return administers(member) && members.filter(administers).length === 1;
}

function lastAdministratorText({ login }: SpaceMember): string {
  return `${login} is the only person with the Administers role. Give it to someone else first.`;
}

// Their roles go with them.
async function deleteMember(tx: Tx, space: number, member: SpaceMember): Promise<void> {
  await closeInvitesOf(tx, space, member);
  await tx.delete(spaceMembers).where(and(eq(spaceMembers.spaceId, space), eq(spaceMembers.userId, member.userId)));
}

// Whoever stops administering the space could otherwise take their place or their role back with the link of an invite they made.
async function closeInvitesOf(tx: Tx, space: number, { userId }: SpaceMember): Promise<void> {
  await tx.update(spaceInvites).set({ closedAt: sql`now()`, email: null }).where(and(eq(spaceInvites.spaceId, space), eq(spaceInvites.invitedBy, userId), isNull(spaceInvites.closedAt)));
}
