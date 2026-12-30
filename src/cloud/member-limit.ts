import type { MemberLimit } from "../core/limits";

const FREE_PLAN = 3;

// setting: the spaces with a limit of their own, which the person who runs Rulark Cloud sets (README), as "12:10,15:none".
// An entry that cannot be read leaves its space with the limit of the free plan.
export function cloudMemberLimit(setting: string | undefined, ignored: (entry: string) => void): MemberLimit {
  const own = new Map<number, number | null>();
  for (const entry of (setting ?? "").split(",").map((e) => e.trim()).filter(Boolean)) {
    const [, space, most] = /^(\d+):([1-9]\d*|none)$/.exec(entry) ?? [];
    if (space) own.set(Number(space), most === "none" ? null : Number(most));
    else ignored(entry);
  }
  return (space) => (own.has(space) ? own.get(space)! : FREE_PLAN);
}
