// The plans of Rulark Cloud: how many spaces a person creates, and how many active Rules each holds.
import { and, count, eq, ne, notInArray, sql } from "drizzle-orm";
import { type Limits, SpaceRefused } from "../core/limits";
import type { Tx } from "../core/rules";
import type { Db } from "../db/client";
import { personBonuses, spaces, spaceTrials } from "../db/schema";

const FREE_RULES = 100; // CLOUD-003
const TRIAL_RULES = 1000; // RULARK-098

// RULARK-088: whether this person has their free space, leaving out the one being created.
async function hasFreeSpace(db: Db | Tx, userId: string, creating = 0): Promise<boolean> {
  const onTrial = db.select({ id: spaceTrials.spaceId }).from(spaceTrials);
  const [free] = await db.select({ spaces: count() }).from(spaces).where(and(eq(spaces.createdBy, userId), ne(spaces.id, creating), notInArray(spaces.id, onTrial)));
  return free!.spaces > 0;
}

export const plans: Limits = {
  // A trial has its own limit; the bonus of who created a space counts while it is their free one (CLOUD-014).
  // One statement, because every request on a space asks.
  async activeRules(db, space) {
    const { rows } = await db.execute<{ trial: boolean; bonus: number }>(sql`
      select exists (select 1 from ${spaceTrials} t where t.space_id = s.id) as trial, coalesce(b.rules, 0) as bonus
      from (select ${space}::int as id) s left join ${spaces} p on p.id = s.id
      left join ${personBonuses} b on b.user_id = p.created_by
        -- One space takes the bonus, even for someone who created several before there were plans.
        and p.id = (select min(f.id) from ${spaces} f where f.created_by = p.created_by and not exists (select 1 from ${spaceTrials} t where t.space_id = f.id))`);
    const { trial, bonus } = rows[0]!;
    return trial ? { plan: TRIAL_RULES, bonus: 0 } : { plan: FREE_RULES, bonus };
  },
  // CLOUD-004: the trial is a person's only one, so they hear about it before they start it.
  async beforeSpace(db, userId) {
    const [had] = await db.select({ spaceId: spaceTrials.spaceId }).from(spaceTrials).where(eq(spaceTrials.userId, userId));
    if (had || !(await hasFreeSpace(db, userId))) return undefined;
    return "You already have a free space, so this one starts your only 30-day trial.";
  },
  // RULARK-088: among the spaces a person created, one is free, and one more starts the only trial they get.
  async spaceCreated(tx, { space, userId }) {
    // Two creations by one person take turns, so the second one counts the first.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"spaces of " + userId}))`);
    if (!(await hasFreeSpace(tx, userId, space))) return;
    const [trial] = await tx.insert(spaceTrials).values({ userId, spaceId: space }).onConflictDoNothing().returning({ spaceId: spaceTrials.spaceId });
    if (!trial) throw new SpaceRefused("More spaces need the paid plan: you have your free space and have used your trial.");
  },
};
