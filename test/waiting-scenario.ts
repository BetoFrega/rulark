import { expect } from "vitest";
import { listUntakenDeltas, takeDelta } from "../src/core/deltas";
import { changeRule, createRule, getRule, setRefinement, withdrawApproval } from "../src/core/rules";
import type { SpaceDb } from "../src/core/texts";
import { approvePending } from "./db";

const actor = { by: "Beto", via: "web" } as const;

// The states of approved versions that cite Rules, the same on each store. product: the prefix of one with no Rules yet.
export async function waitingTransitions(db: SpaceDb, product: string): Promise<void> {
  const add = async (sentence: string) => (await createRule(db, { product, area: "Waiting", sentence }, actor)).id;
  const rewrite = (id: string, sentence: string) => changeRule(db, id, { sentence, changeReason: "Because." }, actor);
  const state = async (id: string) => {
    const { approved, waiting, waitingFor, refinement } = await getRule(db, id);
    return { approved: approved?.number ?? null, waiting: waiting?.number ?? null, waitingFor, marked: refinement !== null };
  };
  const inEffect = (approved: number) => ({ approved, waiting: null, waitingFor: [], marked: false });
  const deltaOf = async (id: string) => (await listUntakenDeltas(db, product)).find((d) => d.ruleId === id);

  // A version that cites an undecided Rule waits, can be taken, and takes effect by itself.
  const a = await add("Options.");
  const b = await add(`Uses [the options](${a}).`);
  await approvePending(db, b);
  expect(await state(b)).toEqual({ approved: null, waiting: 1, waitingFor: [a], marked: false });
  expect(await deltaOf(b)).toMatchObject({ toVersion: 1, waitingFor: [a] });
  await takeDelta(db, b, { ...actor, version: 1 });
  await approvePending(db, a);
  expect(await state(b)).toEqual(inEffect(1));
  expect(await deltaOf(b)).toBeUndefined();

  // The version in effect before a waiting one stays, and citers are marked only when it is replaced.
  const c = await add("Undecided.");
  const d = await add(`Follows [the use](${b}).`);
  await approvePending(db, d);
  await rewrite(b, `Uses [the options](${a}) and [more](${c}).`);
  await approvePending(db, b);
  expect(await state(b)).toEqual({ approved: 1, waiting: 2, waitingFor: [c], marked: false });
  expect((await state(d)).marked).toBe(false);
  await approvePending(db, c);
  expect(await state(b)).toEqual(inEffect(2));
  expect((await state(d)).marked).toBe(true);

  // Rules that cite each other take effect together.
  const e = await add("One side.");
  const f = await add(`Mirrors [one side](${e}).`);
  await rewrite(e, `Mirrors [the other side](${f}).`);
  await approvePending(db, e);
  expect((await state(e)).waitingFor).toEqual([f]);
  await approvePending(db, f);
  expect([await state(e), await state(f)]).toEqual([inEffect(1), inEffect(1)]);

  // Withdrawing the approval of a cited Rule sends its citer back to wait; a waiting approval can be withdrawn.
  await setRefinement(db, d, false, actor);
  await withdrawApproval(db, a, { ...actor, version: 1, reason: "Wrong." });
  expect(await state(b)).toEqual({ approved: null, waiting: 2, waitingFor: [a], marked: true });
  expect((await state(d)).waitingFor).toEqual([b]);
  await withdrawApproval(db, d, { ...actor, version: 1, reason: "Not yet." });
  expect((await getRule(db, d)).pending!.number).toBe(1);
  expect((await state(d)).waiting).toBeNull();
}
