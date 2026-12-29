// The bonus of extra active Rules that the operator of Rulark Cloud gives a person (CLOUD-014).
import { and, asc, eq, notInArray, sql } from "drizzle-orm";
import { countActive } from "../core/limits";
import { inSpace } from "../core/spaces";
import type { Db } from "../db/client";
import { personBonuses, spaces, spaceTrials, users } from "../db/schema";
import { plans } from "./plans";

const MOST = 100_000; // Far above what one database holds, and within an integer column.

export class InvalidBonus extends Error {}

export interface Bonus {
  userId: string;
  login: string;
  rules: number;
  reason: string | null;
  // Their free space, which the bonus counts in; none when they have not created one.
  space?: { name: string; active: number; limit: number };
}

// What the operator sees before saving: who the person is, their bonus, and how full their free space is.
export async function bonusOf(db: Db, login: string): Promise<Bonus> {
  const [person, another] = await db
    .select({ userId: users.id, login: users.githubLogin, rules: personBonuses.rules, reason: personBonuses.reason })
    .from(users)
    .leftJoin(personBonuses, eq(personBonuses.userId, users.id))
    .where(eq(sql`lower(${users.githubLogin})`, login.trim().toLowerCase()));
  if (!person) throw new InvalidBonus(`Nobody with the GitHub login ${login.trim()} has signed in.`);
  // A login is read at sign-in, so one that changed hands on GitHub can be on two accounts.
  if (another) throw new InvalidBonus(`Two accounts have the GitHub login ${person.login}.`);
  const bonus: Bonus = { userId: person.userId, login: person.login!, rules: person.rules ?? 0, reason: person.reason };
  const onTrial = db.select({ id: spaceTrials.spaceId }).from(spaceTrials);
  const [space] = await db.select({ id: spaces.id, name: spaces.name }).from(spaces).where(and(eq(spaces.createdBy, person.userId), notInArray(spaces.id, onTrial))).orderBy(asc(spaces.id)).limit(1);
  if (!space) return bonus;
  const limit = await plans.activeRules(db, space.id);
  return { ...bonus, space: { name: space.name, active: await inSpace(db, space.id, countActive), limit: limit.plan + limit.bonus } };
}

export async function setBonus(db: Db, login: string, { rules, reason }: { rules: number; reason: string }): Promise<void> {
  if (!Number.isInteger(rules) || rules < 0 || rules > MOST) throw new InvalidBonus(`The bonus is a whole number from 0 to ${MOST}.`);
  if (!reason.trim()) throw new InvalidBonus("Say why this person gets the bonus.");
  const { userId } = await bonusOf(db, login);
  const value = { rules, reason: reason.trim(), setAt: new Date() };
  await db.insert(personBonuses).values({ userId, ...value }).onConflictDoUpdate({ target: personBonuses.userId, set: value });
}
