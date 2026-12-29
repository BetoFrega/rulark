import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { InvalidMember } from "./members";
import { InvalidRule, type Tx } from "./rules";
import type { SpaceTx } from "./texts";

// What an instance limits (ADR 0008). A Rulark that passes none limits nothing.
export interface Limits {
  // The most active Rules the space holds, or null when it has no limit.
  activeRules(db: Db | Tx, space: number): Promise<number | null>;
  // What the page that creates a space has to say to this person before they create it, if anything.
  beforeSpace(db: Db, userId: string): Promise<string | undefined>;
  // Called in the transaction that creates a space. Throws SpaceRefused to undo it.
  spaceCreated(tx: Tx, created: { space: number; userId: string }): Promise<void>;
}

export class SpaceRefused extends InvalidMember {}

// Refuses Rules that would take the space past its limit. Creations and returns of Rules in one space take turns from here to
// the end of their transaction, so two of them cannot both take the last place.
export async function ensureRoom(tx: SpaceTx, limit: number | null, adding: number): Promise<void> {
  if (limit === null) return;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('rules of ' || current_schema()))`);
  const { rows } = await tx.execute<{ active: number }>(
    sql`select count(*)::int as active from rules r where coalesce((select m."to" from rule_moves m where m.rule_id = r.id order by m.id desc limit 1), 'active') = 'active'`,
  );
  const { active } = rows[0]!;
  if (active + adding > limit) {
    throw new InvalidRule(`This space holds at most ${limit} active Rules, and it has ${active}. To make room, archive a Rule that nobody built, or put one that was never approved in the icebox.`);
  }
}
