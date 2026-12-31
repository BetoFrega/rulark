// The core functions that record who did an action and how, for tests that do not care: they act as a person in the web app.
import * as deltas from "../src/core/deltas";
import * as rules from "../src/core/rules";
import type { Calls, SpaceActions } from "../src/core/space-actions";
import type { Run } from "../src/core/spaces";

const actor: rules.Actor = { by: "local user", via: "web" };
type Db = Parameters<typeof rules.createRule>[0];
type Input<F extends (...args: never[]) => unknown> = Omit<Parameters<F>[2], "via">;

export const createRule = (db: Db, input: rules.NewRule) => rules.createRule(db, input, actor);
export const changeRule = (db: Db, id: string, change: rules.RuleChange) => rules.changeRule(db, id, change, actor);
export const setPriority = (db: Db, id: string, priority: rules.Priority) => rules.setPriority(db, id, priority, actor);
export const withdrawPending = (db: Db, id: string, input: Input<typeof rules.withdrawPending>) => rules.withdrawPending(db, id, { ...input, via: "web" });
export const withdrawApproval = (db: Db, id: string, input: Input<typeof rules.withdrawApproval>) => rules.withdrawApproval(db, id, { ...input, via: "web" });
export const setRefinement = (db: Db, id: string, marked: boolean, by = actor.by) => rules.setRefinement(db, id, marked, { ...actor, by });
export const askQuestion = (db: Db, id: string, input: Input<typeof rules.askQuestion>) => rules.askQuestion(db, id, { ...input, via: "web" });
export const answerQuestion = (db: Db, id: string, input: Input<typeof rules.answerQuestion>) => rules.answerQuestion(db, id, { ...input, via: "web" });
export const moveRule = (db: Db, id: string, kind: rules.MoveKind, input: Omit<Parameters<typeof rules.moveRule>[3], "via">) => rules.moveRule(db, id, kind, { ...input, via: "web" });
export const archiveRules = (db: Db, ids: string[], input: Input<typeof rules.archiveRules>) => rules.archiveRules(db, ids, { ...input, via: "web" });
export const takeDelta = (db: Db, id: string, input: Omit<Parameters<typeof deltas.takeDelta>[2], "via">) => deltas.takeDelta(db, id, { ...input, via: "asked" });
export const recordPullRequest = (db: Db, id: string, input: Omit<Parameters<typeof deltas.recordPullRequest>[2], "via" | "by">) => deltas.recordPullRequest(db, id, { ...input, by: "local user", via: "asked" });
export const releaseDelta = (db: Db, id: string, input: Omit<Parameters<typeof deltas.releaseDelta>[2], "via">) => deltas.releaseDelta(db, id, { ...input, via: "asked" });

// The actions of a space, each asked on its own, for a test that takes several steps.
export const stepsIn = (run: Run) => new Proxy({} as SpaceActions, { get: (_, name: keyof Calls) => (...args: never[]) => run((space) => (space[name] as (...args: never[]) => never)(...args)) });
