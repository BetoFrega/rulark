import { and, asc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { spaceMembers, spacePrefixes, spaceRoles, spaces } from "../db/schema";
import { listMembers, setRoles, type SpaceMember } from "./members";
import { type Role, roles } from "./roles";
import type { Origin, Tx } from "./rules";
import { type SpaceActions, spaceActions } from "./space-actions";
import { type Encryption, textsOf, withTexts } from "./texts";

// Who a request speaks for. userId is null on the Node entries, where nobody signs in and all work is in the first space.
export interface Person {
  login: string;
  userId: string | null;
}

// Runs the work on one space, in one transaction. space: what the person can do there.
export type Run = <T>(work: (space: SpaceActions & { roles: ReadonlySet<Role> }) => Promise<T>) => Promise<T>;

// The spaces that a person reaches.
export interface Reach {
  // The space that has the product with this prefix. When the person is not in it, or nobody has it, the work runs in their own
  // space, which does not have it either: the person gets the same answer in both cases.
  at(prefix: string | undefined): Run;
  own: Run;
  // The members of their own space.
  members: {
    list(): Promise<{ members: SpaceMember[]; roles: ReadonlySet<Role> }>;
    setRoles(member: string, change: { roles: Role[]; shown: Role[] }): Promise<void>;
  };
}

export class NoSpace extends Error {
  constructor() {
    super("You are not in any space of this Rulark, so there is no product or Rule to show or change.");
  }
}

const FIRST_SPACE = 1;

// A space as one person reaches it. textKey: see spaces in src/db/schema.ts.
interface Space {
  id: number;
  textKey: string | null;
  roles: ReadonlySet<Role>;
}

// via: where the request comes from, which every action records.
export function reachOf(db: Db, person: Person, via: Origin, encryption?: Encryption): Reach {
  return reachesOf(db, person, encryption)(via);
}

// The same, for a request whose actions come in different ways: over MCP, each tool call declares its own. All of them share the
// request's one database connection.
export function reachesOf(db: Db, person: Person, encryption?: Encryption): (via: Origin) => Reach {
  // On Workers a request has one database connection. Its transactions take turns, or two of them would share a space.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const result = last.then(run, run);
    last = result.catch(() => {});
    return result;
  };
  const enter = <T>(prefix: string | undefined, work: (space: Space) => Promise<T>): Promise<T> =>
    inTurn(async () => {
      const space = person.userId === null ? { ...(await firstSpace(db)), roles: new Set(roles) } : await spaceOf(db, person.userId, prefix);
      if (space === undefined) throw new NoSpace();
      return work(space);
    });
  const atAs = (via: Origin) => (prefix: string | undefined): Run => (work) =>
    enter(prefix, async ({ id, roles, textKey }) => {
      const texts = await textsOf(db, id, textKey, encryption);
      return inSpace(db, id, (tx) => work({ roles, ...spaceActions(withTexts(tx, texts), { login: person.login, via, roles }) }));
    });
  return (via) => ({
    at: atAs(via),
    own: atAs(via)(undefined),
    members: {
      list: () => enter(undefined, async ({ id, roles }) => ({ members: await listMembers(db, id), roles })),
      setRoles: (member, change) => enter(undefined, ({ id }) => setRoles(db, id, { member, ...change, by: person })),
    },
  });
}

async function firstSpace(db: Db): Promise<Omit<Space, "roles">> {
  const [space] = await db.select({ id: spaces.id, textKey: spaces.textKey }).from(spaces).where(eq(spaces.id, FIRST_SPACE));
  return space!;
}

// The roles are read on every request, so a change to them holds from the next one.
async function spaceOf(db: Db, userId: string, prefix: string | undefined): Promise<Space | undefined> {
  const own = db.select({ role: spaceRoles.role }).from(spaceRoles).where(and(eq(spaceRoles.spaceId, spaceMembers.spaceId), eq(spaceRoles.userId, spaceMembers.userId)));
  const [space] = await db
    .select({ id: spaceMembers.spaceId, textKey: spaces.textKey, roles: sql<Role[]>`array(${own})` })
    .from(spaceMembers)
    .innerJoin(spaces, eq(spaces.id, spaceMembers.spaceId))
    .leftJoin(spacePrefixes, and(eq(spacePrefixes.spaceId, spaceMembers.spaceId), eq(spacePrefixes.prefix, prefix?.trim().toUpperCase() ?? "")))
    .where(eq(spaceMembers.userId, userId))
    .orderBy(asc(sql`${spacePrefixes.prefix} is null`), asc(spaceMembers.spaceId))
    .limit(1);
  return space && { ...space, roles: new Set(space.roles) };
}

// The space that has the product with this prefix, whoever asks: for the CI of a repository, which proves who it is on its own.
export async function spaceOfPrefix(db: Db, prefix: string): Promise<(<T>(work: (tx: Tx) => Promise<T>) => Promise<T>) | undefined> {
  const [found] = await db.select({ id: spacePrefixes.spaceId }).from(spacePrefixes).where(eq(spacePrefixes.prefix, prefix.trim().toUpperCase()));
  const space = found?.id;
  return space ? (work) => inSpace(db, space, work) : undefined;
}

// The only place that knows where a space is. The role cannot read the shared tables, and the setting shows it the rows of this
// space alone (ADR 0005). All three end with the transaction.
export function inSpace<T>(db: Db, space: number, work: (tx: Tx) => Promise<T>): Promise<T> {
  const schema = `space_${space}`;
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('role', 'rulark_space', true), set_config('search_path', ${schema}, true), set_config('rulark.space', ${schema}, true)`);
    return work(tx);
  });
}
