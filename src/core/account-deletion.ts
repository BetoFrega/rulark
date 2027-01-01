// A person deletes their own account (RULARK-218). They ask, confirm with a link sent to their email, and what Rulark
// keeps about them goes. What they did in a space keeps their GitHub login.
import { and, asc, eq, gt, inArray, isNull, like, or, sql } from "drizzle-orm";
import { atomically, type Db } from "../db/client";
import { fromNow, now, together } from "#store";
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

// Where a person stands in one of their spaces: its only member, its only administrator, or free to leave. absent: they are not
// in it, whatever the directory says.
export type Standing = "alone" | "shared" | "free" | "absent";
export type StandingIn = (space: number, userId: string) => Promise<Standing>;

// What deleting an account does outside the tables that spaces share.
export interface Accounts {
  standingIn: StandingIn;
  // Throws InvalidMember when the link does not hold, or a space holds the person back.
  erase(token: string, userId: string, instance?: InstanceData): Promise<void>;
}

export function standingOf(userId: string, members: string[], administrators: string[]): Standing {
  if (!members.includes(userId)) return "absent";
  if (administrators.length !== 1 || administrators[0] !== userId) return "free";
  return members.length === 1 ? "alone" : "shared";
}

const standingAmong =
  (db: Db | Tx): StandingIn =>
  async (space, userId) => {
    const members = await listMembers(db, space);
    const administrators = members.filter((m) => m.roles.some((r) => r.role === "administers"));
    return standingOf(userId, members.map((m) => m.userId), administrators.map((m) => m.userId));
  };

export const accountsIn = (db: Db): Accounts => ({ standingIn: standingAmong(db), erase: (token, userId, instance) => eraseAccount(db, token, userId, instance) });

export async function deletionPlan(db: Db | Tx, standingIn: StandingIn, userId: string): Promise<DeletionPlan> {
  const own = await db
    .select({ id: spaces.id, name: spaces.name, blockedAt: spaces.blockedAt, deletesAt: spaces.deletesAt })
    .from(directory)
    .innerJoin(spaces, eq(spaces.id, directory.spaceId))
    .where(eq(directory.userId, userId))
    .orderBy(asc(spaces.id));
  const [person] = await db.select({ blockedAt: users.blockedAt }).from(users).where(eq(users.id, userId));
  const plan: DeletionPlan = { blocking: [], left: [], personBlocked: person?.blockedAt != null };
  for (const { id, name, blockedAt, deletesAt } of own) {
    const standing = await standingIn(id, userId);
    if (standing === "free") plan.left.push(name);
    else if (standing !== "absent") plan.blocking.push({ id, name, why: blockedAt ? "blocked" : deletesAt ? "scheduled" : standing });
  }
  return plan;
}

export async function refuseHeldBack(db: Db | Tx, standingIn: StandingIn, userId: string): Promise<void> {
  const plan = await deletionPlan(db, standingIn, userId);
  if (plan.blocking.length > 0) throw new InvalidMember(refusalText(plan));
}

const identifierOf = async (token: string) => `delete-account:${await hashOf(token)}`;

// Returns the token of the link and where to send it. A new ask replaces the one before.
export async function askAccountDeletion(db: Db, standingIn: StandingIn, userId: string, instance?: InstanceData): Promise<{ token: string; email: string }> {
  const token = newToken();
  const identifier = await identifierOf(token);
  await refuseHeldBack(db, standingIn, userId);
  const [asker] = await db.select({ email: users.email, githubId: users.githubId }).from(users).where(eq(users.id, userId));
  const email = await addressOf(db, asker!, instance);
  await together(db, (q) => [
    q.delete(verifications).where(and(like(verifications.identifier, "delete-account:%"), eq(verifications.value, userId))),
    q.insert(verifications).values({ id: identifier, identifier, value: userId, expiresAt: fromNow(DELETION_LINK_HOURS * 3_600_000) }),
  ]);
  return { token, email };
}

const liveLink = async (token: string, userId: string) => and(eq(verifications.identifier, await identifierOf(token)), eq(verifications.value, userId), gt(verifications.expiresAt, now()));

export async function checkDeletionLink(db: Db, token: string, userId: string): Promise<void> {
  const [found] = await db.select({ id: verifications.id }).from(verifications).where(await liveLink(token, userId));
  if (!found) throw new InvalidMember(NO_LONGER_VALID);
}

// Other deletion links, and the authorization codes of agents not yet exchanged, which name the person with no foreign key.
export const namesPerson = (userId: string) => or(eq(verifications.value, userId), like(verifications.value, `%"userId":${JSON.stringify(userId)}%`));

// All of it in one transaction.
async function eraseAccount(db: Db, token: string, userId: string, instance?: InstanceData): Promise<void> {
  const link = await liveLink(token, userId);
  return atomically(db, async (tx) => {
    const used = await tx.delete(verifications).where(link).returning({ id: verifications.id });
    if (used.length === 0) throw new InvalidMember(NO_LONGER_VALID);
    // Nobody creates a space in their name meanwhile, which would be left with no members.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for("update");
    // Locked in order, as every change to a space's members locks it, so nobody joins or stops administering meanwhile.
    const mine = tx.select({ id: directory.spaceId }).from(directory).where(eq(directory.userId, userId));
    await tx.select({ id: spaces.id }).from(spaces).where(inArray(spaces.id, mine)).orderBy(asc(spaces.id)).for("update");
    await refuseHeldBack(tx, standingAmong(tx), userId);
    const [gone] = await tx.select({ email: users.email, githubId: users.githubId }).from(users).where(eq(users.id, userId));
    const addresses = [gone!.email];
    if (instance && gone!.githubId) {
      const confirmed = await instance.address(tx, gone!.githubId);
      if (confirmed) addresses.push(confirmed);
      for (const write of instance.erase(tx, gone!.githubId)) await write;
    }
    const theirs = inArray(sql`lower(${spaceInvites.email})`, addresses.map((a) => a.toLowerCase()));
    await tx.update(spaceInvites).set({ closedAt: now() }).where(and(theirs, isNull(spaceInvites.closedAt)));
    await tx.update(spaceInvites).set({ email: null }).where(theirs);
    await tx.delete(verifications).where(namesPerson(userId));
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
