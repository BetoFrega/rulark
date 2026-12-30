import { listUntakenDeltas, recordPullRequest, releaseDelta, takeDelta } from "./deltas";
import { changeProduct, connectRepository, countRules, disconnectRepository, listProducts, type Product, registerProduct } from "./products";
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
  type MoveKind,
  moveRule,
  type NewRule,
  type Priority,
  type ReviewedVersion,
  type Rule,
  type RuleChange,
  setPriority,
  setRefinement,
  withdrawPending,
} from "./rules";
import type { SpaceTx } from "./texts";

// What a person is in one space.
export interface Membership {
  login: string;
  via: Actor["via"];
  roles: ReadonlySet<Role>;
}

export type SpaceActions = ReturnType<typeof spaceActions>;

// Everything a person, or their agent, can do with the products and Rules of a space, signed with their login and how the action came. The web app and
// MCP get a space only as this, so each action says here which role it needs.
// changed: called with the id of each Rule that an action changed, or recorded a pull request for.
export function spaceActions(tx: SpaceTx, { login: by, via, roles }: Membership, changed: (ids: string[]) => void = () => {}) {
  const actor: Actor = { by, via };
  const changing = async (action: Promise<Rule>): Promise<Rule> => {
    const rule = await action;
    changed([rule.id]);
    return rule;
  };
  const only = <A extends unknown[], T>(role: Role, action: string, run: (...args: A) => Promise<T>) => async (...args: A): Promise<T> => {
    if (!roles.has(role)) throw new MissingRole(missingRoleText([role], action));
    return run(...args);
  };
  // Which role a move needs depends on the Rule, so the move asks this once it holds the Rule.
  const refuse = (rule: Rule, kind: MoveKind) => {
    const needed = rolesToMove(rule, kind);
    return hasAny(roles, needed) ? null : `${rule.id} ${rule.approved ? "has an approved version" : rule.place === "icebox" ? "is in the icebox" : "was never approved"}. ${missingRoleText(needed, "move it")}`;
  };
  return {
    listProducts: () => listProducts(tx),
    countRules: () => countRules(tx),
    getRule: (id: string) => getRule(tx, id),
    listRuleRecords: () => listRuleRecords(tx),
    listRules: (filter: Parameters<typeof listRules>[1]) => listRules(tx, filter),
    listAreas: (product: string | undefined) => listAreas(tx, product),
    listOpenQuestions: (product: string | undefined) => listOpenQuestions(tx, product),
    listUntakenDeltas: (product: string | undefined) => listUntakenDeltas(tx, product),
    askQuestion: (id: string, input: { version: number; reason: string }) => askQuestion(tx, id, { ...input, ...actor }),

    createRule: only("writes", "create a Rule", (input: NewRule) => changing(createRule(tx, input, actor))),
    changeRule: only("writes", "change a Rule", (id: string, change: RuleChange) => changing(changeRule(tx, id, change, actor))),
    withdrawPending: only("writes", "withdraw a change", (id: string, input: { reason: string; reviewed?: ReviewedVersion }) => changing(withdrawPending(tx, id, { ...input, ...actor }))),
    answerQuestion: only("writes", "answer a question", (id: string, input: { question: number; answer: string }) => answerQuestion(tx, id, { ...input, ...actor })),

    approveRule: only("approves", "approve a version", (id: string, reviewed: ReviewedVersion | undefined) => changing(approveRule(tx, id, { by, reviewed }))),
    // Everybody, as a question: marking says that a Rule needs another look.
    setRefinement: (id: string, marked: boolean) => setRefinement(tx, id, marked, actor),
    setPriority: only("approves", "set the priority of a Rule", (id: string, priority: Priority) => setPriority(tx, id, priority, actor)),
    moveRule: (id: string, kind: MoveKind, reason: string) => changing(moveRule(tx, id, kind, { ...actor, reason, refuse })),
    archiveRules: async (ids: string[], reason: string) => {
      const archived = await archiveRules(tx, ids, { ...actor, reason, refuse });
      changed(archived);
      return archived;
    },

    takeDelta: only("builds", "take a Delta", (id: string, version: number) => takeDelta(tx, id, { version, ...actor })),
    recordPullRequest: only("builds", "record a pull request", (id: string, input: { version: number; pullRequest: string }) => changing(recordPullRequest(tx, id, { ...input, ...actor }))),
    releaseDelta: only("builds", "release a Delta", (id: string, input: { version: number; reason: string }) => changing(releaseDelta(tx, id, { ...input, ...actor }))),

    registerProduct: only("administers", "register a product", (product: Product) => registerProduct(tx, product)),
    changeProduct: only("administers", "change a product", (prefix: string | undefined, change: Partial<Product>) => changeProduct(tx, prefix, change)),
    connectRepository: only("administers", "connect a repository", (prefix: string | undefined, repository: string) => connectRepository(tx, prefix, { repository, by })),
    disconnectRepository: only("administers", "disconnect a repository", (prefix: string | undefined) => disconnectRepository(tx, prefix)),
  };
}
