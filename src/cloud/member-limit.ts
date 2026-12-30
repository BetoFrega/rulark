import type { MemberLimit, SpaceLimit } from "../core/limits";

const FREE_PLAN = { most: 3, more: "More people need the paid plan, which is not for sale yet." };

// setting: the spaces with a limit of their own, which the person who runs Rulark Cloud sets (README), as "12:10,15:none".
// An entry that cannot be read leaves its space with the limit of the free plan.
export function cloudMemberLimit(setting: string | undefined, ignored: (entry: string) => void): MemberLimit {
  const own = new Map<number, SpaceLimit>();
  for (const entry of (setting ?? "").split(",").map((e) => e.trim()).filter(Boolean)) {
    const [, space, most] = /^(\d+):([1-9]\d*|none)$/.exec(entry) ?? [];
    // A limit of its own is not the limit of a plan, so there is nothing to buy.
    if (space) own.set(Number(space), most === "none" ? { most: null } : { most: Number(most), more: "" });
    else ignored(entry);
  }
  return (space) => own.get(space) ?? FREE_PLAN;
}
