// A person deletes their own account (RULARK-218). They ask, confirm with a link sent to their email, and what Rulark
// keeps about them goes in one transaction. What they did in a space keeps their GitHub login.
import { and, asc, eq, gt, inArray, isNull, like, or, sql } from "drizzle-orm";
import { atomically, type Db } from "../db/client";
import { fromNow, now } from "#store";
import { directory, spaceInvites } from "#members";
import { spaces, users, verifications } from "#shared-tables";
import { addressOf, type InstanceData } from "./account";
import { InvalidMember, listMembers } from "./members";
import type { Tx } from "./rules";
import { hashOf, newToken } from "./tokens";

export const DELETION_LINK_HOURS = 1;

const NO_LONGER_VALID = "This link is no longer valid. It works once, for one hour, and only for the person who asked for it. Ask again from your account's page.";

// What deleting the account would do to each of the person's spaces.
export interface DeletionPlan {
  // Where only they administer: the account is not deleted while there is one. why says what stands between them and that.
  blocking: { id: number; name: string; why: "blocked" | "scheduled" | "alone" | "shared" }[];
  // The ones they leave.
  left: string[];
  // The operator blocked the person, who then can neither hand a space over nor delete it.
  personBlocked: boolean;
}

export async function deletionPlan(db: Db | Tx, userId: string): Promise<DeletionPlan> {
  const own = await db
    .select({ id: spaces.id, name: spaces.name, blockedAt: spaces.blockedAt, deletesAt: spaces.deletesAt })
    .from(directory)
    .innerJoin(spaces, eq(spaces.id, directory.spaceId))
    .where(eq(directory.userId, userId))
    .orderBy(asc(spaces.id));
  const [person] = await db.select({ blockedAt: users.blockedAt }).from(users).where(eq(users.id, userId));
  const plan: DeletionPlan = { blocking: [], left: [], personBlocked: person?.blockedAt != null };
  for (const { id, name, blockedAt, deletesAt } of own) {
    const members = await listMembers(db, id);
    const administrators = members.filter((m) => m.roles.some((r) => r.role === "administers"));
    if (administrators.length !== 1 || administrators[0]!.userId !== userId) plan.left.push(name);
    else plan.blocking.push({ id, name, why: blockedAt ? "blocked" : deletesAt ? "scheduled" : members.length === 1 ? "alone" : "shared" });
  }
  return plan;
}

const identifierOf = async (token: string) => `delete-account:${await hashOf(token)}`;

// Returns the token of the link and where to send it. A new ask replaces the one before.
export async function askAccountDeletion(db: Db, userId: string, instance?: InstanceData): Promise<{ token: string; email: string }> {
  const token = newToken();
  const identifier = await identifierOf(token);
  return atomically(db, async (tx) => {
    const plan = await deletionPlan(tx, userId);
    if (plan.blocking.length > 0) throw new InvalidMember(refusalText(plan));
    await tx.delete(verifications).where(and(like(verifications.identifier, "delete-account:%"), eq(verifications.value, userId)));
    await tx.insert(verifications).values({ id: identifier, identifier, value: userId, expiresAt: fromNow(DELETION_LINK_HOURS * 3_600_000) });
    const [asker] = await tx.select({ email: users.email, githubId: users.githubId }).from(users).where(eq(users.id, userId));
    return { token, email: await addressOf(tx, asker!, instance) };
  });
}

const liveLink = async (token: string, userId: string) => and(eq(verifications.identifier, await identifierOf(token)), eq(verifications.value, userId), gt(verifications.expiresAt, now()));

export async function checkDeletionLink(db: Db, token: string, userId: string): Promise<void> {
  const [found] = await db.select({ id: verifications.id }).from(verifications).where(await liveLink(token, userId));
  if (!found) throw new InvalidMember(NO_LONGER_VALID);
}

export async function deleteAccount(db: Db, token: string, userId: string, instance?: InstanceData): Promise<void> {
  const link = await liveLink(token, userId);
  return atomically(db, async (tx) => {
    const used = await tx.delete(verifications).where(link).returning({ id: verifications.id });
    if (used.length === 0) throw new InvalidMember(NO_LONGER_VALID);
    // Nobody creates a space in their name meanwhile, which would be left with no members.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    // Locked in order, as every change to a space's members locks it, so nobody joins or stops administering meanwhile.
    const mine = tx.select({ id: directory.spaceId }).from(directory).where(eq(directory.userId, userId));
    await tx.select({ id: spaces.id }).from(spaces).where(inArray(spaces.id, mine)).orderBy(asc(spaces.id)).for("update");
    const plan = await deletionPlan(tx, userId);
    if (plan.blocking.length > 0) throw new InvalidMember(refusalText(plan));
    const [gone] = await tx.select({ email: users.email, githubId: users.githubId }).from(users).where(eq(users.id, userId));
    const addresses = [gone!.email];
    if (instance && gone!.githubId) {
      const confirmed = await instance.address(tx, gone!.githubId);
      if (confirmed) addresses.push(confirmed);
      await instance.erase(tx, gone!.githubId);
    }
    const theirs = inArray(sql`lower(${spaceInvites.email})`, addresses.map((a) => a.toLowerCase()));
    await tx.update(spaceInvites).set({ closedAt: now() }).where(and(theirs, isNull(spaceInvites.closedAt)));
    await tx.update(spaceInvites).set({ email: null }).where(theirs);
    // Other deletion links, and the authorization codes of agents not yet exchanged, which name the person with no foreign key.
    await tx.delete(verifications).where(or(eq(verifications.value, userId), like(verifications.value, `%"userId":${JSON.stringify(userId)}%`)));
    // Sign-ins, sessions, agents, memberships, roles and the invites they made go with the person.
    await tx.delete(users).where(eq(users.id, userId));
  });
}

const list = (names: string[]) => new Intl.ListFormat("en").format(names);

export function refusalText({ blocking, personBlocked }: DeletionPlan): string {
  const of = (...why: DeletionPlan["blocking"][number]["why"][]) => blocking.filter((space) => why.includes(space.why)).map((space) => space.name);
  const sentences = [`You cannot delete your account yet: you are the only person who administers ${list(blocking.map((space) => space.name))}.`];
  const say = (names: string[], sentence: (spaces: string) => string) => void (names.length > 0 && sentences.push(sentence(list(names))));
  if (personBlocked) say(of("alone", "shared"), (names) => `While your account is blocked, you cannot hand over or delete ${names}.`);
  else {
    say(of("shared"), (names) => `Give the Administers role to someone else in ${names}, or delete the space.`);
    say(of("alone"), (names) => `Delete ${names} first: nobody else is a member.`);
  }
  say(of("scheduled"), (names) => `The deletion of ${names} is scheduled: wait until it is erased${personBlocked ? "" : ", or delete it now"}.`);
  say(of("blocked"), (names) => `The operator blocked ${names}: nobody can hand it over or delete it until it is unblocked.`);
  return sentences.join(" ");
}
