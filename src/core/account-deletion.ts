// A person deletes their own account (RULARK-218). They ask, confirm with a link sent to their email, and what Rulark
// keeps about them goes in one transaction. What they did in a space keeps their GitHub login.
import { and, asc, eq, inArray, like, or, sql } from "drizzle-orm";
import { atomically, type Db } from "../db/client";
import { spaceInvites, spaceMembers, spaces, users, verifications } from "../db/schema";
import { addressOf, type InstanceData } from "./account";
import { eraseSpace } from "./erase-space";
import { InvalidMember, listMembers } from "./members";
import type { Tx } from "./rules";
import { hashOf, newToken } from "./tokens";

export const DELETION_LINK_HOURS = 1;

const NO_LONGER_VALID = "This link is no longer valid. It works once, for one hour, and only for the person who asked for it. Ask again from your account's page.";

// What deleting the account would do to each of the person's spaces, by name.
export interface DeletionPlan {
  // Where they are the only member: erased with the account.
  erased: string[];
  // Where only they administer and others stay: the account is not deleted until someone else does.
  blocking: string[];
  // The ones they leave.
  left: string[];
  // Blocked by the operator: nothing in them is erased, and they do not hold the deletion back.
  kept: string[];
}

export async function deletionPlan(db: Db | Tx, userId: string): Promise<DeletionPlan & { erasedIds: number[] }> {
  const own = await db
    .select({ id: spaces.id, name: spaces.name, blockedAt: spaces.blockedAt })
    .from(spaceMembers)
    .innerJoin(spaces, eq(spaces.id, spaceMembers.spaceId))
    .where(eq(spaceMembers.userId, userId))
    .orderBy(asc(spaces.id));
  const plan = { erased: [] as string[], erasedIds: [] as number[], blocking: [] as string[], left: [] as string[], kept: [] as string[] };
  for (const { id, name, blockedAt } of own) {
    if (blockedAt) {
      plan.kept.push(name);
      continue;
    }
    const members = await listMembers(db, id);
    const administrators = members.filter((m) => m.roles.some((r) => r.role === "administers"));
    if (members.length === 1) {
      plan.erased.push(name);
      plan.erasedIds.push(id);
    } else if (administrators.length === 1 && administrators[0]!.userId === userId) plan.blocking.push(name);
    else plan.left.push(name);
  }
  return plan;
}

const identifierOf = async (token: string) => `delete-account:${await hashOf(token)}`;

// Returns the token of the link and where to send it. A new ask replaces the one before.
export async function askAccountDeletion(db: Db, userId: string, instance?: InstanceData): Promise<{ token: string; email: string }> {
  const token = newToken();
  const identifier = await identifierOf(token);
  return atomically(db, async (tx) => {
    const { blocking } = await deletionPlan(tx, userId);
    if (blocking.length > 0) throw new InvalidMember(blockedText(blocking));
    await tx.delete(verifications).where(and(like(verifications.identifier, "delete-account:%"), eq(verifications.value, userId)));
    await tx.insert(verifications).values({ id: identifier, identifier, value: userId, expiresAt: sql`now() + make_interval(hours => ${DELETION_LINK_HOURS})` });
    const [asker] = await tx.select({ email: users.email, githubId: users.githubId }).from(users).where(eq(users.id, userId));
    return { token, email: await addressOf(tx, asker!, instance) };
  });
}

const liveLink = async (token: string, userId: string) => and(eq(verifications.identifier, await identifierOf(token)), eq(verifications.value, userId), sql`${verifications.expiresAt} > now()`);

export async function checkDeletionLink(db: Db, token: string, userId: string): Promise<void> {
  const [found] = await db.select({ id: verifications.id }).from(verifications).where(await liveLink(token, userId));
  if (!found) throw new InvalidMember(NO_LONGER_VALID);
}

export async function deleteAccount(db: Db, token: string, userId: string, instance?: InstanceData): Promise<{ erasedSpaces: number }> {
  const link = await liveLink(token, userId);
  return atomically(db, async (tx) => {
    const used = await tx.delete(verifications).where(link).returning({ id: verifications.id });
    if (used.length === 0) throw new InvalidMember(NO_LONGER_VALID);
    // Nobody creates a space in their name meanwhile, which would be left with no members.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    // Locked in order, as every change to a space's members locks it, so nobody joins or stops administering meanwhile.
    const mine = tx.select({ id: spaceMembers.spaceId }).from(spaceMembers).where(eq(spaceMembers.userId, userId));
    await tx.select({ id: spaces.id }).from(spaces).where(inArray(spaces.id, mine)).orderBy(asc(spaces.id)).for("update");
    const { blocking, erasedIds } = await deletionPlan(tx, userId);
    if (blocking.length > 0) throw new InvalidMember(blockedText(blocking));
    for (const id of erasedIds) {
      await tx.update(spaces).set({ deletesAt: sql`now()` }).where(eq(spaces.id, id));
      await eraseSpace(tx, id);
    }
    const [gone] = await tx.select({ email: users.email, githubId: users.githubId }).from(users).where(eq(users.id, userId));
    const addresses = [gone!.email];
    if (instance && gone!.githubId) {
      const confirmed = await instance.address(tx, gone!.githubId);
      if (confirmed) addresses.push(confirmed);
      await instance.erase(tx, gone!.githubId);
    }
    await tx.update(spaceInvites).set({ closedAt: sql`coalesce(${spaceInvites.closedAt}, now())`, email: null }).where(inArray(sql`lower(${spaceInvites.email})`, addresses.map((a) => a.toLowerCase())));
    // Other deletion links, and the authorization codes of agents not yet exchanged, which name the person with no foreign key.
    await tx.delete(verifications).where(or(eq(verifications.value, userId), like(verifications.value, `%"userId":${JSON.stringify(userId)}%`)));
    // Sign-ins, sessions, agents, memberships, roles and the invites they made go with the person.
    await tx.delete(users).where(eq(users.id, userId));
    return { erasedSpaces: erasedIds.length };
  });
}

export function blockedText(spaces: string[]): string {
  return `You cannot delete your account yet: only you administer ${new Intl.ListFormat("en").format(spaces)}, which other people are in. Give the Administers role to someone else there, or delete the space. A space that is being deleted takes no changes: cancel its deletion first, or wait until it is erased.`;
}
