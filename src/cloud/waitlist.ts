import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { waitlist } from "./schema";

// What an account needs for its joining to count as a point (CLOUD-022).
export const COUNTS_AFTER_DAYS = 90;
export const COUNTS_WITH_REPOSITORIES = 1;

export interface Account {
  githubId: string;
  githubLogin: string;
  githubEmail: string | null;
  createdAt: Date;
  publicRepositories: number;
}

export interface Waiting {
  githubId: string;
  githubLogin: string;
  linkCode: string;
  joinedAt: Date;
  points: number;
  broughtBy: string | null;
  // The place in the queue, from 1.
  place: number;
}

// Joining again changes nothing, so the date stays and nobody gains a second point.
export async function join(db: Db, account: Account, linkCode: string | undefined, now = new Date()): Promise<void> {
  const [bringer] = linkCode ? await db.select({ githubId: waitlist.githubId }).from(waitlist).where(eq(waitlist.linkCode, linkCode)) : [];
  const broughtBy = bringer && bringer.githubId !== account.githubId ? bringer.githubId : null;
  const counted =
    broughtBy !== null &&
    now.getTime() - account.createdAt.getTime() >= COUNTS_AFTER_DAYS * 24 * 60 * 60 * 1000 &&
    account.publicRepositories >= COUNTS_WITH_REPOSITORIES;
  const code = [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, "0")).join("");
  await db
    .insert(waitlist)
    .values({ githubId: account.githubId, githubLogin: account.githubLogin, githubEmail: account.githubEmail, linkCode: code, joinedAt: now, broughtBy, counted })
    .onConflictDoUpdate({ target: waitlist.githubId, set: { githubLogin: account.githubLogin, githubEmail: account.githubEmail } });
}

// Everyone still waiting, in queue order (CLOUD-023).
export async function queue(db: Db): Promise<Waiting[]> {
  const points = sql<number>`(select count(*)::int from cloud_waitlist b where b.brought_by = cloud_waitlist.github_id and b.counted)`;
  const rows = await db
    .select({
      githubId: waitlist.githubId,
      githubLogin: waitlist.githubLogin,
      linkCode: waitlist.linkCode,
      joinedAt: waitlist.joinedAt,
      points: points.as("points"),
      broughtBy: sql<string | null>`(select b.github_login from cloud_waitlist b where b.github_id = cloud_waitlist.brought_by)`,
    })
    .from(waitlist)
    .where(isNull(waitlist.letInAt))
    .orderBy(desc(sql`points`), asc(waitlist.joinedAt), asc(waitlist.githubId));
  return rows.map((row, index) => ({ ...row, place: index + 1 }));
}

export async function entry(db: Db, githubId: string) {
  const [row] = await db.select().from(waitlist).where(eq(waitlist.githubId, githubId));
  return row;
}

export async function isLetIn(db: Db, githubId: string): Promise<boolean> {
  const rows = await db.select({ githubId: waitlist.githubId }).from(waitlist).where(and(eq(waitlist.githubId, githubId), isNotNull(waitlist.letInAt)));
  return rows.length > 0;
}

// Answers whether this call let the person in; a second one for the same person does not.
export async function letIn(db: Db, githubId: string, now = new Date()): Promise<boolean> {
  const rows = await db
    .update(waitlist)
    .set({ letInAt: now })
    .where(and(eq(waitlist.githubId, githubId), isNull(waitlist.letInAt)))
    .returning({ githubId: waitlist.githubId });
  return rows.length > 0;
}
