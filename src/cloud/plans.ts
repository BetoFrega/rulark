// The plans of Rulark Cloud: how many spaces a person creates, and how many active Rules each holds.
import { and, count, eq, ne, notInArray, sql } from "drizzle-orm";
import { type Limits, SpaceRefused } from "../core/limits";
import { spaceRuleLimits, spaces, spaceTrials } from "../db/schema";

const FREE_RULES = 100; // RULARK-052
const TRIAL_RULES = 1000; // RULARK-098

export const plans: Limits = {
  // The limit that the operator set for the space counts over the one of its plan (CLOUD-014).
  // One statement, because every request on a space asks.
  async activeRules(db, space) {
    const { rows } = await db.execute<{ own: boolean; rules: number | null; trial: boolean }>(sql`
      select o.space_id is not null as own, o.active_rules as rules, exists (select 1 from ${spaceTrials} t where t.space_id = s.id) as trial
      from (select ${space}::int as id) s left join ${spaceRuleLimits} o on o.space_id = s.id`);
    const { own, rules, trial } = rows[0]!;
    if (own) return rules;
    return trial ? TRIAL_RULES : FREE_RULES;
  },
  // RULARK-088: among the spaces a person created, one is free, and one more starts the only trial they get.
  async spaceCreated(tx, { space, userId }) {
    // Two creations by one person take turns, so the second one counts the first.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"spaces of " + userId}))`);
    const onTrial = tx.select({ id: spaceTrials.spaceId }).from(spaceTrials);
    const [free] = await tx.select({ spaces: count() }).from(spaces).where(and(eq(spaces.createdBy, userId), ne(spaces.id, space), notInArray(spaces.id, onTrial)));
    if (free!.spaces === 0) return;
    const [trial] = await tx.insert(spaceTrials).values({ userId, spaceId: space }).onConflictDoNothing().returning({ spaceId: spaceTrials.spaceId });
    if (!trial) throw new SpaceRefused("More spaces need the paid plan: you have your free space and have used your trial.");
  },
};
