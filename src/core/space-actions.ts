import type { RolesIn } from "./access";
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
  getRuleRecords,
  listAreas,
  listOpenQuestions,
  listRuleRecords,
  listRuleRecordsOfPullRequest,
  listRules,
  type MoveKind,
  moveRule,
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
  rolesIn: RolesIn;
  via: Actor["via"];
}

export type SpaceActions = ReturnType<typeof spaceActions>;

// Everything a person, or their agent, can do with the products and Rules of a space, signed with their login and how the action came. The web app and
// MCP get a space only as this, so each action says here which role it needs, and in which product.
export function spaceActions(tx: SpaceTx, { login: by, via, rolesIn }: Membership) {
  const actor: Actor = { by, via };
  const only = <F, R extends unknown[], T>(role: Role, action: string, productOf: (first: NoInfer<F>) => string | undefined, run: (first: F, ...rest: R) => Promise<T>) => async (first: F, ...rest: R): Promise<T> => {
    if (!rolesIn(productOf(first)).has(role)) throw new MissingRole(missingRoleText([role], action));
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
    listProducts: () => listProducts(tx),
    findProduct: (product: string | undefined) => findProduct(tx, product),
    countRules: () => countRules(tx),
    getRule: (id: string) => getRule(tx, id),
    listRuleRecords: () => listRuleRecords(tx),
    getRuleRecords: (ids: string[]) => getRuleRecords(tx, ids),
    listRuleRecordsOfPullRequest: (address: string) => listRuleRecordsOfPullRequest(tx, address),
    // Only who administers the whole space, so no product is left out (RULARK-220).
    exportSpace: only("administers", "download this space", () => undefined, async () => ({
      products: await listProducts(tx),
      rules: (await listRuleRecords(tx)).map(({ rule, versions }) => ({ id: rule.id, area: rule.area, priority: rule.priority, priorityBy: rule.priorityBy, priorityVia: rule.priorityVia, refinement: rule.refinement, place: rule.place, versions, moves: rule.moves, takes: rule.takes, marks: rule.marks })),
    })),
    listRules: (filter: Parameters<typeof listRules>[1]) => listRules(tx, filter),
    listAreas: (product: string | undefined) => listAreas(tx, product),
    listOpenQuestions: (product: string | undefined) => listOpenQuestions(tx, product),
    listUntakenDeltas: (product: string | undefined) => listUntakenDeltas(tx, product),
    askQuestion: (id: string, input: { version: number; reason: string }) => askQuestion(tx, id, { ...input, ...actor }),

    createRule: inProduct("writes", "create a Rule", ({ product }: NewRule) => product, (input: NewRule) => createRule(tx, input, actor)),
    changeRule: only("writes", "change a Rule", ofRule, (id: string, change: RuleChange) => changeRule(tx, id, change, actor)),
    withdrawPending: only("writes", "withdraw a change", ofRule, (id: string, input: { reason: string; reviewed?: ReviewedVersion }) => withdrawPending(tx, id, { ...input, ...actor })),
    answerQuestion: only("writes", "answer a question", ofRule, (id: string, input: { question: number; answer: string }) => answerQuestion(tx, id, { ...input, ...actor })),

    approveRule: only("approves", "approve a version", ofRule, (id: string, reviewed: ReviewedVersion | undefined) => approveRule(tx, id, { by, reviewed })),
    withdrawApproval: only("approves", "withdraw an approval", ofRule, (id: string, input: { version: number; reason: string; seen?: string }) => withdrawApproval(tx, id, { ...input, ...actor })),
    // Everybody, as a question: marking says that a Rule needs another look.
    setRefinement: (id: string, marked: boolean) => setRefinement(tx, id, marked, actor),
    setPriority: only("approves", "set the priority of a Rule", ofRule, (id: string, priority: Priority) => setPriority(tx, id, priority, actor)),
    moveRule: (id: string, kind: MoveKind, reason: string) => moveRule(tx, id, kind, { ...actor, reason, refuse }),
    archiveRules: (ids: string[], reason: string) => archiveRules(tx, ids, { ...actor, reason, refuse }),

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
