import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { InvalidMember } from "./members";
import { InvalidRule, type Tx } from "./rules";
import type { SpaceTx } from "./texts";

// What an instance limits (ADR 0008). A Rulark that passes none limits nothing.
// The most active Rules a space holds: what its plan allows, plus the bonus on it.
export interface RuleLimit {
  plan: number;
  bonus: number;
}

export interface Limits {
  activeRules(db: Db | Tx, space: number): Promise<RuleLimit>;
  // What the page that creates a space has to say to this person before they create it, if anything.
  beforeSpace(db: Db, userId: string): Promise<string | undefined>;
  // Called in the transaction that creates a space. Throws SpaceRefused to undo it.
  spaceCreated(tx: Tx, created: { space: number; userId: string }): Promise<void>;
}

export class SpaceRefused extends InvalidMember {}

// Refuses Rules that would take the space past its limit. Creations and returns of Rules in one space take turns from here to
// the end of their transaction, so two of them cannot both take the last place.
export async function ensureRoom(tx: SpaceTx, limit: RuleLimit | null, adding: number): Promise<void> {
  if (limit === null) return;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('rules of ' || current_schema()))`);
  const active = await countActive(tx);
  const most = limit.plan + limit.bonus;
  if (active + adding > most) {
    throw new InvalidRule(`This space holds at most ${most} active Rules, and it has ${active}. To make room, archive a Rule that nobody built, or put one that was never approved in the icebox.`);
  }
}

export async function countActive(tx: Tx | SpaceTx): Promise<number> {
  const { rows } = await tx.execute<{ active: number }>(
    sql`select count(*)::int as active from rules r where coalesce((select m."to" from rule_moves m where m.rule_id = r.id order by m.id desc limit 1), 'active') = 'active'`,
  );
  return rows[0]!.active;
}
