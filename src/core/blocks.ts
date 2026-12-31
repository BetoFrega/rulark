// What the operator of a Rulark does against abuse, from a command and without a deploy. Blocking deletes nothing.
import { eq, inArray, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { now } from "#store";
import { spacePrefixes, spaces, users } from "#shared-tables";

export const PERSON_BLOCKED = "The operator of this Rulark blocked your account. Nothing was deleted.";

// Whether it found an account with this login.
export async function setPersonBlocked(db: Db, login: string, blocked: boolean): Promise<boolean> {
  const found = await db
    .update(users)
    .set({ blockedAt: blocked ? now() : null })
    .where(eq(sql`lower(${users.githubLogin})`, login.trim().toLowerCase()))
    .returning({ id: users.id });
  return found.length > 0;
}

export async function isPersonBlocked(db: Db, userId: string): Promise<boolean> {
  const [person] = await db.select({ blockedAt: users.blockedAt }).from(users).where(eq(users.id, userId));
  return person?.blockedAt != null;
}

// Blocks one space: by its id, or by the prefix of one of its products, since names of spaces can repeat. Returns its name, or
// undefined when there is no such space.
export async function setSpaceBlocked(db: Db, named: string, blocked: boolean): Promise<string | undefined> {
  const holder = db.select({ id: spacePrefixes.spaceId }).from(spacePrefixes).where(eq(spacePrefixes.prefix, named.trim().toUpperCase()));
  const [space] = await db
    .update(spaces)
    .set({ blockedAt: blocked ? now() : null })
    .where(/^\d{1,9}$/.test(named) ? eq(spaces.id, Number(named)) : inArray(spaces.id, holder))
    .returning({ name: spaces.name });
  return space?.name;
}
