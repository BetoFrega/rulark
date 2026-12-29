import { and, asc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { spaceMembers, spacePrefixes, spaceRoles, spaces } from "../db/schema";
import type { Limits } from "./limits";
import { acceptInvite, cancelInvite, type Invitation, listInvites, makeInvite, type OpenInvite, readInvitation } from "./invites";
import { administer, InvalidMember, leaveSpace, listMembers, removeMember, setRoles, type SpaceMember } from "./members";
import { type Role, roles } from "./roles";
import { validSpaceName } from "./space-name";
import type { Origin, Tx } from "./rules";
import { type SpaceActions, spaceActions } from "./space-actions";
import { type Encryption, textsOf, withTexts } from "./texts";

// Who a request speaks for. userId is null on the Node entries, where nobody signs in and all work is in the first space.
export interface Person {
  login: string;
  userId: string | null;
}

export interface SpaceRef {
  id: number;
  name: string;
}

// Runs the work on one space, in one transaction. space: which one it is, and what the person can do there.
export type Run = <T>(work: (space: SpaceActions & SpaceRef & { roles: ReadonlySet<Role> }) => Promise<T>) => Promise<T>;

// The spaces that a person reaches.
export interface Reach {
  // The space that has the product with this prefix. When the person is not in it, or nobody has it, the work runs in their own
  // space, which does not have it either: the person gets the same answer in both cases.
  at(prefix: string | undefined): Run;
  // The space they chose last, or else the oldest space they are in.
  own: Run;
  // One space, by its id: for a form, which names the space its page showed. Throws NotInSpace when the person is not in it.
  in(space: number): Run;
  spaces: {
    // Every space of the person, oldest first. None on a Rulark where nobody signs in.
    list(): Promise<SpaceRef[]>;
    // What the instance has to say to the person before they create a space.
    beforeCreating(): Promise<string | undefined>;
    // Creates a space with the person as its only member, with every role, and returns its id.
    create(name: string): Promise<number>;
    rename(space: number, name: string): Promise<void>;
  };
  // The members of a space, and the invites that administrators see. A change names its space, so a page that stayed open never
  // changes another one. Each of these throws NotInSpace when the person is not in the space it names.
  members: {
    // Their own space, when none is named.
    list(space?: number): Promise<{ id: number; space: string; members: SpaceMember[]; invites: OpenInvite[]; roles: ReadonlySet<Role> }>;
    setRoles(space: number, member: string, change: { roles: Role[]; shown: Role[] }): Promise<void>;
    remove(space: number, member: string): Promise<string>;
    leave(space: number): Promise<string>;
    invite(space: number, input: { roles: Role[]; email: string | null }): Promise<{ token: string; space: string }>;
    cancelInvite(space: number, invite: number): Promise<void>;
  };
  // The space that an invite link leads to, which the person may not be in.
  invitation(token: string): { read(): Promise<Invitation>; accept(): Promise<string> };
}

export class NoSpace extends Error {
  constructor() {
    super("You are not in any space of this Rulark, so there is no product or Rule to show or change.");
  }
}

// Says the same for a space that does not exist.
class NotInSpace extends InvalidMember {
  constructor() {
    super("Nothing was changed: you are not a member of the space that this page was for.");
  }
}

const FIRST_SPACE = 1;

// A space as one person reaches it. textKey: see spaces in src/db/schema.ts.
interface Space {
  id: number;
  name: string;
  textKey: string | null;
  roles: ReadonlySet<Role>;
}

// via: where the request comes from, which every action records.
// preferred: the space the person chose last, which may not be theirs anymore.
export function reachOf(db: Db, person: Person, via: Origin, encryption?: Encryption, preferred?: number, limits?: Limits): Reach {
  return reachesOf(db, person, encryption, preferred, limits)(via);
}

// The same, for a request whose actions come in different ways: over MCP, each tool call declares its own. All of them share the
// request's one database connection.
export function reachesOf(db: Db, person: Person, encryption?: Encryption, preferred?: number, limits?: Limits): (via: Origin) => Reach {
  // On Workers a request has one database connection. Its transactions take turns, or two of them would share a space.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const result = last.then(run, run);
    last = result.catch(() => {});
    return result;
  };
  const signedIn = () => {
    if (person.userId === null) throw new InvalidMember("Nobody signs in to this Rulark, so nobody can create, join or leave a space.");
    return person.userId;
  };
  const enter = <T>(wanted: Wanted, work: (space: Space) => Promise<T>): Promise<T> =>
    inTurn(async () => {
      const space = person.userId === null ? { ...(await firstSpace(db)), roles: new Set(roles) } : await spaceOf(db, person.userId, { preferred, ...wanted });
      if (wanted.id !== undefined && space?.id !== wanted.id) throw new NotInSpace();
      if (space === undefined) throw new NoSpace();
      return work(space);
    });
  const runAs = (via: Origin) => (wanted: Wanted): Run => (work) =>
    enter(wanted, async ({ id, name, roles, textKey }) => {
      const texts = await textsOf(db, id, textKey, encryption);
      // Read before the space opens, because its role does not reach the shared tables.
      const ruleLimit = limits ? await limits.activeRules(db, id) : null;
      return inSpace(db, id, (tx) => work({ id, name, roles, ...spaceActions(withTexts(tx, texts), { login: person.login, via, roles, ruleLimit }) }));
    });
  return (via) => ({
    at: (prefix) => runAs(via)({ prefix }),
    own: runAs(via)({}),
    in: (space) => runAs(via)({ id: space }),
    spaces: {
      list: () => inTurn(async () => (person.userId === null ? [] : listSpaces(db, person.userId))),
      beforeCreating: () => inTurn(async () => (person.userId === null ? undefined : limits?.beforeSpace(db, person.userId))),
      create: (typed) => inTurn(async () => createSpace(db, validSpaceName(typed), signedIn(), limits)),
      rename: (space, typed) =>
        enter({ id: space }, ({ id }) =>
          administer(db, id, { by: person.userId, action: "rename the space" }, async (tx) => {
            await tx.update(spaces).set({ name: validSpaceName(typed) }).where(eq(spaces.id, id));
          }),
        ),
    },
    members: {
      list: (space) =>
        enter({ id: space }, async ({ id, name, roles }) => ({ id, space: name, members: await listMembers(db, id), invites: roles.has("administers") ? await listInvites(db, id) : [], roles })),
      setRoles: (space, member, change) => enter({ id: space }, ({ id }) => setRoles(db, id, { member, ...change, by: person })),
      remove: (space, member) => enter({ id: space }, ({ id }) => removeMember(db, id, { member, by: signedIn() })),
      leave: (space) => enter({ id: space }, ({ id }) => leaveSpace(db, id, signedIn())),
      invite: (space, input) => enter({ id: space }, ({ id }) => makeInvite(db, id, { ...input, by: signedIn() })),
      cancelInvite: (space, invite) => enter({ id: space }, ({ id }) => cancelInvite(db, id, { invite, by: signedIn() })),
    },
    invitation: (token) => ({
      read: () => inTurn(async () => readInvitation(db, token, signedIn())),
      accept: () => inTurn(async () => acceptInvite(db, token, signedIn())),
    }),
  });
}

async function firstSpace(db: Db): Promise<Omit<Space, "roles">> {
  const [space] = await db.select({ id: spaces.id, name: spaces.name, textKey: spaces.textKey }).from(spaces).where(eq(spaces.id, FIRST_SPACE));
  return space!;
}

async function listSpaces(db: Db, userId: string): Promise<SpaceRef[]> {
  return db.select({ id: spaces.id, name: spaces.name }).from(spaceMembers).innerJoin(spaces, eq(spaces.id, spaceMembers.spaceId)).where(eq(spaceMembers.userId, userId)).orderBy(asc(spaces.id));
}

// The database creates the schema, the membership and the roles in one transaction, which the role of the app cannot do itself (ADR 0005).
async function createSpace(db: Db, name: string, userId: string, limits: Limits | undefined): Promise<number> {
  return db.transaction(async (tx) => {
    const { rows } = await tx.execute<{ id: number }>(sql`select rulark_create_space(${name}, ${userId}) as id`);
    const space = rows[0]!.id;
    await limits?.spaceCreated(tx, { space, userId });
    return space;
  });
}

// The space with this id, or the one that has the product with this prefix, or else the one preferred or the person's first.
interface Wanted {
  id?: number;
  prefix?: string;
  preferred?: number;
}

// The roles are read on every request, so a change to them holds from the next one.
async function spaceOf(db: Db, userId: string, { id, prefix, preferred }: Wanted): Promise<Space | undefined> {
  const own = db.select({ role: spaceRoles.role }).from(spaceRoles).where(and(eq(spaceRoles.spaceId, spaceMembers.spaceId), eq(spaceRoles.userId, spaceMembers.userId)));
  const [space] = await db
    .select({ id: spaceMembers.spaceId, name: spaces.name, textKey: spaces.textKey, roles: sql<Role[]>`array(${own})` })
    .from(spaceMembers)
    .innerJoin(spaces, eq(spaces.id, spaceMembers.spaceId))
    .leftJoin(spacePrefixes, and(eq(spacePrefixes.spaceId, spaceMembers.spaceId), eq(spacePrefixes.prefix, prefix?.trim().toUpperCase() ?? "")))
    .where(and(eq(spaceMembers.userId, userId), id === undefined ? undefined : eq(spaceMembers.spaceId, id)))
    .orderBy(asc(sql`${spacePrefixes.prefix} is null`), asc(sql`${spaceMembers.spaceId} <> ${preferred ?? 0}`), asc(spaceMembers.spaceId))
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
