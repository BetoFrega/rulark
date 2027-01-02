import { type Roles, rolesInOf } from "./access";
import { listUntakenDeltas, recordPullRequest, releaseDelta, takeDelta } from "./deltas";
import { changeProduct, connectRepository, countRules, disconnectRepository, findProduct, limitWithdrawal, listProducts, type Product, registerProduct, restrictProduct } from "./products";
import { hasAny, missingRoleText, MissingRole, type Role, rolesToMove } from "./roles";
import {
  type Actor,
  answerQuestion,
  approveRule,
  archiveRules,
  askQuestion,
  changeRule,
  createRule,
  getRule,
  listAreas,
  listOpenQuestions,
  listRuleRecords,
  listRules,
  lowerImpact,
  type MoveKind,
  moveRule,
  raiseImpact,
  type NewRule,
  prefixOf,
  type Priority,
  type ReviewedVersion,
  type Rule,
  type RuleChange,
  setPriority,
  withdrawApproval,
  setRefinement,
  withdrawPending,
} from "./rules";
import type { WithdrawalLimit } from "../db/space-schema";
import type { SpaceTx } from "./texts";

// Who acts in one space, and with which roles in each product.
export interface Membership {
  login: string;
  roles: Roles;
  via: Actor["via"];
}

// Which space it is. deletesAt is set while its deletion is scheduled; it is then read-only.
export interface EnteredSpace {
  id: number;
  name: string;
  deletesAt: Date | null;
}

export type SpaceActions = ReturnType<typeof spaceActions>;

// One action asked of a space, as data: a request can carry it to wherever the space is. Each runs in a transaction of its own,
// so what has to be read or written together is one action. answers is never set: it carries the type of the answer, which is only data too.
export interface Call<T> {
  name: keyof SpaceActions;
  args: unknown[];
  answers?: T;
}

export type Calls = { [K in keyof SpaceActions]: (...args: Parameters<SpaceActions[K]>) => Call<Awaited<ReturnType<SpaceActions[K]>>> };

// Names an action, instead of running it.
export const calls = new Proxy({} as Calls, { get: (_, name: keyof SpaceActions) => (...args: unknown[]) => ({ name, args }) });

export function perform<T>(actions: SpaceActions, { name, args }: Call<T>): Promise<T> {
  return (actions[name] as (...args: unknown[]) => Promise<T>)(...args);
}

// Everything a person, or their agent, can do with the products and Rules of a space, signed with their login and how the action came. The web app and
// MCP get a space only as this, so each action says here which role it needs, and in which product.
export function spaceActions(tx: SpaceTx, space: EnteredSpace, { login: by, via, roles }: Membership) {
  const rolesIn = rolesInOf(roles);
  const actor: Actor = { by, via };
  const only = <F, R extends unknown[], T>(role: Role | Role[], action: string, productOf: (first: NoInfer<F>) => string | undefined, run: (first: F, ...rest: R) => Promise<T>) => async (first: F, ...rest: R): Promise<T> => {
    const needed = [role].flat();
    if (!hasAny(rolesIn(productOf(first)), needed)) throw new MissingRole(missingRoleText(needed, action));
    return run(first, ...rest);
  };
  const ofRule = (id: string) => prefixOf(id);
  // For an action that names its product: a wrong prefix gets the products to choose from, not the lack of a role in it.
  const inProduct = <F, R extends unknown[], T>(role: Role, action: string, productOf: (first: NoInfer<F>) => string | undefined, run: (first: F, ...rest: R) => Promise<T>) => {
    const allowed = only(role, action, productOf, run);
    return async (first: F, ...rest: R): Promise<T> => {
      if (!rolesIn(productOf(first)).has(role)) await findProduct(tx, productOf(first));
      return allowed(first, ...rest);
    };
  };
  const named = (prefix: string | undefined) => prefix;
  // Which role a move needs depends on the Rule, so the move asks this once it holds the Rule.
  const refuse = (rule: Rule, kind: MoveKind) => {
    const needed = rolesToMove(rule, kind);
    return hasAny(rolesIn(rule.product.prefix), needed) ? null : `${rule.id} ${rule.approved ? "has an approved version" : rule.wasApproved ? "was approved before" : rule.place === "icebox" ? "is in the icebox" : "was never approved"}. ${missingRoleText(needed, "move it")}`;
  };
  return {
    whichSpace: async () => space,
    // What the page of the Rules shows.
    overview: async () => ({ space, roles, records: await listRuleRecords(tx), products: await listProducts(tx) }),
    listProducts: () => listProducts(tx),
    findProduct: (product: string | undefined) => findProduct(tx, product),
    listCountedProducts: async () => {
      const rules = await countRules(tx);
      return { space, roles, products: (await listProducts(tx)).map((p) => ({ ...p, rules: rules.get(p.prefix) ?? 0 })) };
    },
    getRule: (id: string) => getRule(tx, id),
    // The Rule with this id, and those that the person can approve: the roles can differ from one product to the other.
    listApprovable: async (id: string) => (await listRuleRecords(tx)).map((r) => r.rule).filter((rule) => rule.id === id || rolesIn(rule.product.prefix).has("approves")),
    // Only who administers the whole space, so no product is left out (RULARK-220).
    exportSpace: only("administers", "download this space", () => undefined, async () => ({
      space: space.id,
      products: await listProducts(tx),
      rules: (await listRuleRecords(tx)).map(({ rule, versions }) => ({ id: rule.id, area: rule.area, derivedFrom: rule.derivedFrom, priority: rule.priority, priorityBy: rule.priorityBy, priorityVia: rule.priorityVia, refinement: rule.refinement, place: rule.place, versions, moves: rule.moves, takes: rule.takes, marks: rule.marks })),
    })),
    listRules: (filter: Parameters<typeof listRules>[1]) => listRules(tx, filter),
    listAreas: (product: string | undefined) => listAreas(tx, product),
    listOpenQuestions: (product: string | undefined) => listOpenQuestions(tx, product),
    listUntakenDeltas: (product: string | undefined) => listUntakenDeltas(tx, product),
    askQuestion: (id: string, input: { version: number; reason: string; seen?: string }) => askQuestion(tx, id, { ...input, ...actor }),

    createRule: inProduct("writes", "create a Rule", ({ product }: NewRule) => product, (input: NewRule) => createRule(tx, input, actor)),
    changeRule: only("writes", "change a Rule", ofRule, (id: string, change: RuleChange) => changeRule(tx, id, change, actor)),
    withdrawPending: only("writes", "withdraw a change", ofRule, (id: string, input: { reason: string; reviewed?: ReviewedVersion }) => withdrawPending(tx, id, { ...input, ...actor })),
    answerQuestion: only("writes", "answer a question", ofRule, (id: string, input: { question: number; answer: string }) => answerQuestion(tx, id, { ...input, ...actor })),

    approveRule: only("approves", "approve a version", ofRule, (id: string, reviewed: ReviewedVersion | undefined) => approveRule(tx, id, { by, reviewed })),
    lowerImpact: only(["writes", "approves"], "lower the impact of a Rule", ofRule, (id: string, input: { version: number; because: string; seen?: string }) => lowerImpact(tx, id, input)),
    raiseImpact: only(["writes", "approves"], "raise the impact of a Rule", ofRule, (id: string, input: { version: number; seen?: string }) => raiseImpact(tx, id, input, by)),
    withdrawApproval: only("approves", "withdraw an approval", ofRule, (id: string, input: { version: number; reason: string; seen?: string }) => withdrawApproval(tx, id, { ...input, ...actor })),
    // Everybody, as a question: marking says that a Rule needs another look.
    setRefinement: (id: string, marked: boolean) => setRefinement(tx, id, marked, actor),
    setPriority: only("approves", "set the priority of a Rule", ofRule, (id: string, priority: Priority) => setPriority(tx, id, priority, actor)),
    moveRule: (id: string, kind: MoveKind, reason: string, seen?: string[]) => moveRule(tx, id, kind, { ...actor, reason, refuse, seen }),
    archiveRules: (ids: string[], reason: string, seen?: string[]) => archiveRules(tx, ids, { ...actor, reason, refuse, seen }),

    takeDelta: only("builds", "take a Delta", ofRule, (id: string, version: number) => takeDelta(tx, id, { version, ...actor })),
    recordPullRequest: only("builds", "record a pull request", ofRule, (id: string, input: { version: number; pullRequest: string }) => recordPullRequest(tx, id, { ...input, ...actor })),
    releaseDelta: only("builds", "release a Delta", ofRule, (id: string, input: { version: number; reason: string }) => releaseDelta(tx, id, { ...input, ...actor })),

    registerProduct: only("administers", "register a product", () => undefined, (product: Product & { restricted?: boolean }) => registerProduct(tx, product)),
    changeProduct: inProduct("administers", "change a product", named, (prefix: string | undefined, change: Partial<Product>) => changeProduct(tx, prefix, change)),
    // Only the web app offers it (RULARK-061).
    restrictProduct: inProduct("administers", "change who sees a product", named, (prefix: string | undefined, restricted: boolean) => restrictProduct(tx, prefix, restricted)),
    // Only the web app offers it (RULARK-123).
    limitWithdrawal: inProduct("administers", "change until when an approval can be withdrawn", named, (prefix: string | undefined, until: WithdrawalLimit) => limitWithdrawal(tx, prefix, until)),
    connectRepository: inProduct("administers", "connect a repository", named, (prefix: string | undefined, repository: string) => connectRepository(tx, prefix, { repository, by })),
    disconnectRepository: inProduct("administers", "disconnect a repository", named, (prefix: string | undefined) => disconnectRepository(tx, prefix)),
  };
}
