import { and, asc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { spaceMembers, spacePrefixes } from "../db/schema";
import type { Tx } from "./rules";

// Who a request speaks for. userId is null on the Node entries, where nobody signs in and all work is in the first space.
export interface Person {
  login: string;
  userId: string | null;
}

// Runs the work on the products and Rules of one space, in one transaction.
export type Run = <T>(work: (tx: Tx) => Promise<T>) => Promise<T>;

// The spaces that a person reaches.
export interface Reach {
  // The space that has the product with this prefix. When the person is not in it, or nobody has it, the work runs in their own
  // space, which does not have it either: the person gets the same answer in both cases.
  at(prefix: string | undefined): Run;
  own: Run;
}

export class NoSpace extends Error {
  constructor() {
    super("You are not in any space of this Rulark, so there is no product or Rule to show or change.");
  }
}

const FIRST_SPACE = 1;

export function reachOf(db: Db, person: Person): Reach {
  // On Workers a request has one database connection. Its transactions take turns, or two of them would share a space.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const result = last.then(run, run);
    last = result.catch(() => {});
    return result;
  };
  const at = (prefix: string | undefined): Run => (work) =>
    inTurn(async () => {
      const space = person.userId === null ? FIRST_SPACE : await spaceOf(db, person.userId, prefix);
      if (space === undefined) throw new NoSpace();
      return inSpace(db, space, work);
    });
  return { at, own: at(undefined) };
}

async function spaceOf(db: Db, userId: string, prefix: string | undefined): Promise<number | undefined> {
  const [space] = await db
    .select({ id: spaceMembers.spaceId })
    .from(spaceMembers)
    .leftJoin(spacePrefixes, and(eq(spacePrefixes.spaceId, spaceMembers.spaceId), eq(spacePrefixes.prefix, prefix?.trim().toUpperCase() ?? "")))
    .where(eq(spaceMembers.userId, userId))
    .orderBy(asc(sql`${spacePrefixes.prefix} is null`), asc(spaceMembers.spaceId))
    .limit(1);
  return space?.id;
}

// The space that has the product with this prefix, whoever asks: for the CI of a repository, which proves who it is on its own.
export async function spaceOfPrefix(db: Db, prefix: string): Promise<Run | undefined> {
  const [found] = await db.select({ id: spacePrefixes.spaceId }).from(spacePrefixes).where(eq(spacePrefixes.prefix, prefix.trim().toUpperCase()));
  const space = found?.id;
  return space ? (work) => inSpace(db, space, work) : undefined;
}

// The only place that knows where a space is. The role cannot read the shared tables, and the setting shows it the rows of this
// space alone (ADR 0005). All three end with the transaction.
function inSpace<T>(db: Db, space: number, work: (tx: Tx) => Promise<T>): Promise<T> {
  const schema = `space_${space}`;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('role', 'rulark_space', true), set_config('search_path', ${schema}, true), set_config('rulark.space', ${schema}, true)`);
    return work(tx);
  });
}
