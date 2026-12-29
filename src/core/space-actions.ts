import { listUntakenDeltas, recordPullRequest, releaseDelta, takeDelta } from "./deltas";
import { countActive, ensureRoom, type RuleLimit } from "./limits";
import { changeProduct, connectRepository, countRules, disconnectRepository, listProducts, type Product, registerProduct } from "./products";
import { hasAny, missingRoleText, MissingRole, type Role, rolesToMove } from "./roles";
import {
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
  type Room,
  type Rule,
  type RuleChange,
  setPriority,
  withdrawPending,
} from "./rules";
import type { SpaceTx } from "./texts";

// What a person is in one space.
export interface Membership {
  login: string;
  roles: ReadonlySet<Role>;
  // Null when the space has no limit.
  ruleLimit: RuleLimit | null;
}

export type SpaceActions = ReturnType<typeof spaceActions>;

// Everything a person, or their agent, can do with the products and Rules of a space, signed with their login. The web app and
// MCP get a space only as this, so each action says here which role it needs.
export function spaceActions(tx: SpaceTx, { login: by, roles, ruleLimit }: Membership) {
  const room: Room = (within, adding) => ensureRoom(within, ruleLimit, adding);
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
    askQuestion: (id: string, input: { version: number; reason: string }) => askQuestion(tx, id, { ...input, by }),

    // How many active Rules the space has against its limit; undefined when it has none.
    ruleUsage: async () => (ruleLimit ? { active: await countActive(tx), ...ruleLimit } : undefined),

    createRule: only("writes", "create a Rule", (input: NewRule) => createRule(tx, input, room)),
    changeRule: only("writes", "change a Rule", (id: string, change: RuleChange) => changeRule(tx, id, change)),
    withdrawPending: only("writes", "withdraw a change", (id: string, input: { reason: string; reviewed?: ReviewedVersion }) => withdrawPending(tx, id, { ...input, by })),
    answerQuestion: only("writes", "answer a question", (id: string, input: { question: number; answer: string }) => answerQuestion(tx, id, { ...input, by })),

    approveRule: only("approves", "approve a version", (id: string, reviewed: ReviewedVersion | undefined) => approveRule(tx, id, { by, reviewed })),
    setPriority: only("approves", "set the priority of a Rule", (id: string, priority: Priority) => setPriority(tx, id, priority)),
    moveRule: (id: string, kind: MoveKind, reason: string) => moveRule(tx, id, kind, { by, reason, refuse, room }),
    archiveRules: (ids: string[], reason: string) => archiveRules(tx, ids, { by, reason, refuse }),

    takeDelta: only("builds", "take a Delta", (id: string, version: number) => takeDelta(tx, id, { version, by })),
    recordPullRequest: only("builds", "record a pull request", (id: string, input: { version: number; pullRequest: string }) => recordPullRequest(tx, id, input)),
    releaseDelta: only("builds", "release a Delta", (id: string, input: { version: number; reason: string }) => releaseDelta(tx, id, { ...input, by })),

    registerProduct: only("administers", "register a product", (product: Product) => registerProduct(tx, product)),
    changeProduct: only("administers", "change a product", (prefix: string | undefined, change: Partial<Product>) => changeProduct(tx, prefix, change)),
    connectRepository: only("administers", "connect a repository", (prefix: string | undefined, repository: string) => connectRepository(tx, prefix, { repository, by })),
    disconnectRepository: only("administers", "disconnect a repository", (prefix: string | undefined) => disconnectRepository(tx, prefix)),
  };
}
