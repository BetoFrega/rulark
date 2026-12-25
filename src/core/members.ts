import { and, asc, eq, notInArray, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { spaceMembers, spaceRoles, spaces, users } from "../db/schema";
import { missingRole, MissingRole, type Role } from "./roles";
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

export async function listMembers(q: Db | Tx, space: number): Promise<SpaceMember[]> {
  const rows = await q
    .select({ userId: users.id, login: sql<string>`coalesce(${users.githubLogin}, ${users.name})`, role: { role: spaceRoles.role, givenBy: spaceRoles.givenBy, givenAt: spaceRoles.givenAt } })
    .from(spaceMembers)
    .innerJoin(users, eq(users.id, spaceMembers.userId))
    .leftJoin(spaceRoles, and(eq(spaceRoles.spaceId, spaceMembers.spaceId), eq(spaceRoles.userId, spaceMembers.userId)))
    .where(eq(spaceMembers.spaceId, space))
    .orderBy(asc(sql`lower(coalesce(${users.githubLogin}, ${users.name}))`), asc(users.id));
  return [...Map.groupBy(rows, (r) => r.userId).values()].map((own) => ({ userId: own[0]!.userId, login: own[0]!.login, roles: own.flatMap((r) => r.role ?? []) }));
}

// Leaves the member with exactly these roles. A role they keep still says who gave it first, and when.
// shown: the roles on the page the person acted from, so a change someone else made meanwhile is not undone unseen.
// by: the user id of who asks, or null on the Node entries, where nobody signs in.
export async function setRoles(db: Db, space: number, input: { member: string; roles: Role[]; shown: Role[]; by: { login: string; userId: string | null } }): Promise<SpaceMember> {
  return db.transaction(async (tx) => {
    // Changes to the roles of a space run one at a time, so two administrators cannot remove each other.
    await tx.select({ id: spaces.id }).from(spaces).where(eq(spaces.id, space)).for("update");
    const members = await listMembers(tx, space);
    const administers = (m: SpaceMember) => m.roles.some((r) => r.role === "administers");
    if (input.by.userId !== null && !members.some((m) => m.userId === input.by.userId && administers(m))) throw new MissingRole(missingRole(["administers"], "change roles"));
    const member = members.find((m) => m.userId === input.member);
    if (!member) throw new InvalidMember("This person is not a member of the space.");
    const current = member.roles.map((r) => r.role);
    if (current.length !== input.shown.length || !current.every((r) => input.shown.includes(r))) {
      throw new InvalidMember(`Nothing was changed: the roles of ${member.login} changed after you opened this page. Check them, then save again.`);
    }
    if (!input.roles.includes("administers") && administers(member) && members.filter(administers).length === 1) {
      throw new InvalidMember(`${member.login} is the only person with the Administers role. Give it to someone else first.`);
    }
    const own = and(eq(spaceRoles.spaceId, space), eq(spaceRoles.userId, member.userId));
    await tx.delete(spaceRoles).where(and(own, notInArray(spaceRoles.role, input.roles)));
    if (input.roles.length > 0) {
      await tx.insert(spaceRoles).values(input.roles.map((role) => ({ spaceId: space, userId: member.userId, role, givenBy: input.by.login }))).onConflictDoNothing();
    }
    return (await listMembers(tx, space)).find((m) => m.userId === member.userId)!;
  });
}
