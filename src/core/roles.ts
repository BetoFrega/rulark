import type { MoveKind, Rule } from "./rules";

export const roles = ["writes", "approves", "builds", "administers"] as const;
export type Role = (typeof roles)[number];

export const roleNames: Record<Role, string> = { writes: "Writes", approves: "Approves", builds: "Builds", administers: "Administers" };

// The person did not have the role that an action needs.
export class MissingRole extends Error {}

export function missingRoleText(needed: readonly Role[], action: string): string {
  return `You need the ${needed.map((r) => roleNames[r]).join(" or the ")} role in this space to ${action}. Someone who administers the space can give it to you.${needed.includes("writes") ? " You can ask a question on a Rule without any role." : ""}`;
}

// The roles that make this move, any of them. Setting aside or bringing back what someone approved, and moving to or from the
// icebox, belong to who approves. Archiving takes a Rule out of the icebox too.
export function rolesToMove(rule: Rule, kind: MoveKind): readonly Role[] {
  return rule.wasApproved || kind === "put_in_icebox" || rule.place === "icebox" ? ["approves"] : ["writes", "approves"];
}

export function hasAny(own: ReadonlySet<Role>, needed: readonly Role[]): boolean {
  return needed.some((r) => own.has(r));
}
