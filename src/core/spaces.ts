import { and, asc, DrizzleQueryError, eq, inArray, sql } from "drizzle-orm";
import { atomically, type Db } from "../db/client";
import { products } from "../db/space-schema";
import { productMembers, productRoles, spaceMembers, spacePrefixes, spaceRepositories, spaceRoles, spaces } from "../db/schema";
import { type Access, type RolesIn, rolesInProducts, seesProduct, visibleTo } from "./access";
import type { InstanceData } from "./account";
import { askDeletion, cancelDeletion, type Confirmed, confirmDeletion, type DeletionLink, type LinkKind, readDeletionLink } from "./deletion";
import { eraseSpace } from "./erase-space";
import { SpaceFrozen } from "./frozen";
import { acceptInvite, cancelInvite, type Invitation, listInvites, makeInvite, type OpenInvite, readInvitation } from "./invites";
import type { MemberLimit, SpaceLimit } from "./limits";
import { NoSpace, SpaceBlocked } from "./no-space";
import { administer, type GivenRole, InvalidMember, leaveSpace, listMembers, notAMember, removeMember, setProductRoles, setRoles, type SpaceMember } from "./members";
import type { Product } from "./products";
import { type Role, roles } from "./roles";
import { validSpaceName } from "./space-name";
import type { Origin, Tx } from "./rules";
import { type SpaceActions, spaceActions } from "./space-actions";
import { type Encryption, textsOf, viewOf } from "./texts";

// Who a request speaks for. userId is null on the Node entries, where nobody signs in and all work is in the first space.
export interface Person {
  login: string;
  userId: string | null;
}

export interface SpaceRef {
  id: number;
  name: string;
}

// Runs the work on one space, in one transaction. space: which one it is, what the person can do there, and the roles that let them.
// deletesAt is set while the deletion of the space is scheduled; it is then read-only.
export type Entered = SpaceActions & { spaceId: number; name: string; deletesAt: Date | null; rolesIn: RolesIn };
export type Run = <T>(work: (space: Entered) => Promise<T>) => Promise<T>;

// The spaces that a person reaches.
export interface Reach {
  // The space that has the product with this prefix. When the person does not see that product, or nobody has it, the work runs
  // in their own space, where they do not find it either: the person gets the same answer in both cases.
  at(prefix: string | undefined): Run;
  // The space they chose last, or else the oldest space they are in.
  own: Run;
  // The space with this id, or their own without one. Throws NotInSpace when the person is not in it.
  in(space: number | undefined): Run;
  spaces: {
    // Every space of the person, oldest first. None on a Rulark where nobody signs in.
    list(): Promise<SpaceRef[]>;
    // Creates a space with the person as its only member, with every role, and returns its id.
    create(name: string): Promise<number>;
    rename(space: number, name: string): Promise<void>;
  };
  // The members of a space, and the invites that administrators see. A change names its space, so a page that stayed open never
  // changes another one. Each of these throws NotInSpace when the person is not in the space it names. Products are named by prefix.
  members: {
    // Their own space, when none is named.
    list(space?: number): Promise<MemberList>;
    setRoles(space: number, member: string, change: { roles: Role[]; shown: Role[] }): Promise<void>;
    setProductRoles(space: number, member: string, product: string, change: { roles: Role[] | null; shown: Role[] | null }): Promise<{ stays: boolean; login: string }>;
    remove(space: number, member: string): Promise<string>;
    leave(space: number): Promise<string>;
    invite(space: number, input: { roles: Role[]; products: string[] | null; email: string | null }): Promise<{ token: string; space: string }>;
    cancelInvite(space: number, invite: number): Promise<void>;
  };
  // Deleting a space, which each confirmation link of an administrator takes one step further.
  deletion: {
    ask(space: number, input: { kind: LinkKind; typedName?: string }, instance?: InstanceData): Promise<{ token: string; name: string; email: string }>;
    read(token: string): Promise<DeletionLink>;
    confirm(token: string, instance?: InstanceData): Promise<Confirmed>;
    cancel(space: number): Promise<void>;
  };
  // The space that an invite link leads to, which the person may not be in.
  invitation(token: string): { read(): Promise<Invitation>; accept(): Promise<string> };
}

export type SeenMember = Omit<SpaceMember, "products"> & { products: { product: Product; roles: GivenRole[] }[] };
export type SeenInvite = Omit<OpenInvite, "productIds"> & { products: Product[] | null };

// As one person sees it: without the products they do not see, nor who is only in those.
export interface MemberList {
  id: number;
  space: string;
  members: SeenMember[];
  // The products the person sees.
  products: SpaceProduct[];
  // Those the person can cancel.
  invites: SeenInvite[];
  // Set while the deletion of the space is scheduled: nothing in it can then be changed, so administers is false.
  deletesAt: Date | null;
  canceled: { by: string; at: Date } | null;
  // Whether the person can ask for the deletion, or cancel it.
  deletes: boolean;
  // The products whose people they can change, and whether they can change those of the whole space.
  administered: Product[];
  administers: boolean;
  // How many people the space has and may have, which only who administers the whole space is told. null for anyone else,
  // and on a Rulark that limits nothing.
  people: ({ count: number } & SpaceLimit) | null;
}

export type SpaceProduct = Product & { restricted: boolean };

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
  access: Access;
  // Whether it was found by the prefix of a product it has or had.
  byPrefix: boolean;
  blocked: boolean;
  deletesAt: Date | null;
}

// Called with the space and the prefixes of the products whose pull requests an action there can change the check of.
export type ChecksStale = (space: number, prefixes: string[]) => void;

// via: where the request comes from, which every action records.
// preferred: the space the person chose last, which may not be theirs anymore.
export function reachOf(db: Db, person: Person, via: Origin, encryption?: Encryption, preferred?: number, memberLimit?: MemberLimit, checksStale?: ChecksStale): Reach {
  return reachesOf(db, person, encryption, preferred, undefined, memberLimit, checksStale)(via);
}

// The same, for a request whose actions come in different ways: over MCP, each tool call declares its own. All of them share the
// request's one database connection.
// only: for an agent, the only spaces it reaches, among those of the person.
export function reachesOf(db: Db, person: Person, encryption?: Encryption, preferred?: number, only?: readonly number[], memberLimit?: MemberLimit, checksStale?: ChecksStale): (via: Origin) => Reach {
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
      const space = person.userId === null ? { ...(await firstSpace(db)), access: everything, blocked: false, byPrefix: false } : await spaceOf(db, person.userId, { preferred, only, ...wanted });
      if (wanted.id !== undefined && space?.id !== wanted.id) throw new NotInSpace();
      if (space === undefined) throw new NoSpace();
      if (space.blocked) throw new SpaceBlocked(space.name);
      return work(space);
    });
  const runAs = (via: Origin) => (wanted: Wanted): Run => async (work) => {
    const changed: string[] = [];
    let space: number | undefined;
    const found = await enter(wanted, async ({ id, name, access, textKey, byPrefix, deletesAt }) => {
      const texts = await textsOf(db, id, textKey, encryption);
      space = id;
      return inSpace(db, id, async (plain) => {
        const tx = viewOf(plain, { texts, visible: visibleTo(access) });
        if (byPrefix && tx.visible && !(await seesProduct(tx, wanted.prefix!))) return undefined;
        const rolesIn = await rolesInProducts(tx, access);
        return { result: await work({ spaceId: id, name, deletesAt, rolesIn, ...spaceActions(tx, { login: person.login, via, rolesIn }, (prefixes) => changed.push(...prefixes)) }) };
      });
    });
    // Only once the transaction committed.
    if (changed.length > 0) checksStale?.(space!, changed);
    return found ? found.result : runAs(via)({})(work);
  };
  return (via) => ({
    at: (prefix) => runAs(via)({ prefix }),
    own: runAs(via)({}),
    in: (space) => runAs(via)({ id: space }),
    spaces: {
      list: () => inTurn(async () => (person.userId === null ? [] : listSpaces(db, person.userId, only))),
      create: (typed) => inTurn(async () => createSpace(db, validSpaceName(typed), signedIn())),
      rename: (space, typed) =>
        enter({ id: space }, ({ id }) =>
          administer(db, id, { by: person.userId, action: "rename the space" }, async (tx) => {
            await tx.update(spaces).set({ name: validSpaceName(typed) }).where(eq(spaces.id, id));
          }),
        ),
    },
    members: {
      list: (id) => enter({ id }, (space) => memberList(db, space, person, memberLimit)),
      setRoles: (space, member, change) => enter({ id: space }, ({ id }) => setRoles(db, id, { member, ...change, by: person })),
      setProductRoles: (id, member, prefix, change) =>
        enter({ id }, async (space) => {
          const seen = await seenProducts(db, space);
          const [product] = productIds(seen, [prefix]);
          if (!(await listMembers(db, space.id)).filter(seesMember(seen, person)).some((m) => m.userId === member)) throw notAMember();
          return setProductRoles(db, space.id, { member, product: product!, ...change, by: person });
        }),
      remove: (space, member) => enter({ id: space }, ({ id }) => removeMember(db, id, { member, by: signedIn() })),
      leave: (space) => enter({ id: space }, ({ id }) => leaveSpace(db, id, signedIn())),
      invite: (id, { products, ...input }) =>
        enter({ id }, async (space) => makeInvite(db, space.id, { ...input, products: products && productIds(await seenProducts(db, space), products), by: signedIn() })),
      cancelInvite: (space, invite) => enter({ id: space }, ({ id }) => cancelInvite(db, id, { invite, by: signedIn() })),
    },
    deletion: {
      ask: (space, input, instance) => enter({ id: space }, ({ id }) => askDeletion(db, id, { ...input, by: signedIn() }, instance)),
      read: (token) => inTurn(async () => readDeletionLink(db, token, signedIn())),
      confirm: (token, instance) =>
        inTurn(async () => {
          const confirmed = await confirmDeletion(db, token, signedIn(), instance);
          if (confirmed.deletesAt) return confirmed;
          // A failure leaves the space due, and the next run erases it.
          return eraseSpace(db, confirmed.space).then(
            () => confirmed,
            (failure: unknown) => ({ ...confirmed, failure }),
          );
        }),
      cancel: (space) => enter({ id: space }, ({ id }) => cancelDeletion(db, id, signedIn())),
    },
    invitation: (token) => ({
      read: () => inTurn(async () => readInvitation(db, token, signedIn(), memberLimit)),
      accept: () => inTurn(async () => acceptInvite(db, token, signedIn(), memberLimit)),
    }),
  });
}

type SeenProduct = SpaceProduct & { id: number };

function seenProducts(db: Db, { id, access }: Space): Promise<SeenProduct[]> {
  return inSpace(db, id, (tx) => tx.select({ id: products.id, name: products.name, prefix: products.prefix, restricted: products.restricted }).from(products).where(visibleTo(access)).orderBy(asc(sql`lower(${products.name})`), asc(products.prefix)));
}

function productIds(seen: SeenProduct[], prefixes: string[]): number[] {
  return prefixes.map((prefix) => {
    const found = seen.find((p) => p.prefix === prefix.trim().toUpperCase());
    if (!found) throw new InvalidMember(`No product of this space has the prefix ${prefix}.`);
    return found.id;
  });
}

// Who is only in products that the person does not see stays hidden with them.
const seesMember = (seen: SeenProduct[], person: Person) => (m: SpaceMember) => m.whole || m.userId === person.userId || m.products.some((p) => seen.some((s) => s.id === p.id));

async function memberList(db: Db, space: Space, person: Person, memberLimit?: MemberLimit): Promise<MemberList> {
  const { roles, products: included } = space.access;
  const deletes = roles.has("administers");
  const frozen = space.deletesAt !== null;
  const administers = deletes && !frozen;
  const seen = await seenProducts(db, space);
  const administered = frozen ? [] : seen.filter(({ id }) => administers || included.get(id)?.has("administers"));
  const named = <T extends { id: number }>(own: T[]) => seen.flatMap(({ id, ...product }) => own.filter((o) => o.id === id).map((o) => ({ ...o, product })));
  const withoutId = (list: SeenProduct[]): SpaceProduct[] => list.map(({ name, prefix, restricted }) => ({ name, prefix, restricted }));
  const all = await listMembers(db, space.id);
  const members = all.filter(seesMember(seen, person)).map((m) => ({ ...m, products: named(m.products) }));
  const invites = administered.length === 0 && !administers ? [] : (await listInvites(db, space.id)).filter(({ productIds }) => administers || productIds?.every((id) => administered.some((p) => p.id === id)));
  return {
    id: space.id,
    space: space.name,
    members,
    products: withoutId(seen),
    invites: invites.map(({ productIds, ...invite }) => ({ ...invite, products: productIds && named(productIds.map((id) => ({ id }))).map((p) => p.product) })),
    administered: withoutId(administered),
    administers,
    deletesAt: space.deletesAt,
    canceled: await lastCancel(db, space.id),
    deletes,
    people: administers && memberLimit ? { count: all.length, ...memberLimit(space.id) } : null,
  };
}

// Nobody signs in there, so whoever opens it can do everything.
const everything: Access = { roles: new Set(roles), whole: true, products: new Map() };

async function firstSpace(db: Db): Promise<Omit<Space, "access" | "blocked" | "byPrefix">> {
  const [space] = await db.select({ id: spaces.id, name: spaces.name, textKey: spaces.textKey, deletesAt: spaces.deletesAt }).from(spaces).where(eq(spaces.id, FIRST_SPACE));
  return space!;
}

async function listSpaces(db: Db, userId: string, only: readonly number[] | undefined): Promise<SpaceRef[]> {
  return db.select({ id: spaces.id, name: spaces.name }).from(spaceMembers).innerJoin(spaces, eq(spaces.id, spaceMembers.spaceId)).where(and(eq(spaceMembers.userId, userId), among(only))).orderBy(asc(spaces.id));
}

// The database creates the schema, the membership and the roles in one transaction, which the role of the app cannot do itself (ADR 0005).
async function createSpace(db: Db, name: string, userId: string): Promise<number> {
  const { rows } = await db.execute<{ id: number }>(sql`select rulark_create_space(${name}, ${userId}) as id`);
  return rows[0]!.id;
}

// The space with this id, or the one that has the product with this prefix, or else the one preferred or the person's first,
// leaving a blocked one for last.
interface Wanted {
  id?: number;
  prefix?: string;
  preferred?: number;
  only?: readonly number[];
}

const among = (only: readonly number[] | undefined) => only && inArray(spaceMembers.spaceId, [...only]);

// The access is read on every request, so a change to it holds from the next one.
async function spaceOf(db: Db, userId: string, { id, prefix, preferred, only }: Wanted): Promise<Space | undefined> {
  // One row for each role the person has on each space.
  const rows = await db
    .select({ role: spaceRoles.role, id: spaceMembers.spaceId, name: spaces.name, textKey: spaces.textKey, deletesAt: spaces.deletesAt, whole: spaceMembers.whole, blockedAt: spaces.blockedAt, prefix: spacePrefixes.prefix })
    .from(spaceMembers)
    .innerJoin(spaces, eq(spaces.id, spaceMembers.spaceId))
    .leftJoin(spaceRoles, and(eq(spaceRoles.spaceId, spaceMembers.spaceId), eq(spaceRoles.userId, spaceMembers.userId)))
    .leftJoin(spacePrefixes, and(eq(spacePrefixes.spaceId, spaceMembers.spaceId), eq(spacePrefixes.prefix, prefix?.trim().toUpperCase() ?? "")))
    .where(and(eq(spaceMembers.userId, userId), among(only), id === undefined ? undefined : eq(spaceMembers.spaceId, id)))
    .orderBy(asc(sql`${spacePrefixes.prefix} is null`), asc(sql`${spaces.blockedAt} is not null`), asc(sql`${spaceMembers.spaceId} <> ${preferred ?? 0}`), asc(spaceMembers.spaceId));
  const [space] = rows;
  if (!space) return undefined;
  const { id: spaceId, name, textKey, deletesAt, whole, blockedAt, prefix: found } = space;
  const own = rows.flatMap((r) => (r.id === space.id && r.role ? [r.role] : []));
  return { id: spaceId, name, textKey, deletesAt, blocked: blockedAt !== null, byPrefix: found !== null, access: { roles: new Set(own), whole, products: await includedProducts(db, space.id, userId) } };
}

async function includedProducts(db: Db, space: number, userId: string): Promise<Map<number, Set<Role>>> {
  const { spaceId, userId: member, productId } = productMembers;
  const rows = await db
    .select({ productId, role: productRoles.role })
    .from(productMembers)
    .leftJoin(productRoles, and(eq(productRoles.spaceId, spaceId), eq(productRoles.userId, member), eq(productRoles.productId, productId)))
    .where(and(eq(spaceId, space), eq(member, userId)));
  return new Map([...Map.groupBy(rows, (r) => r.productId)].map(([id, own]) => [id, new Set(own.flatMap((r) => r.role ?? []))]));
}

// The space that has the product with this prefix, whoever asks: for the CI of a repository, which proves who it is on its own.
// blocked: the work must not go on; thrown from inside it, it also undoes what it already did.
export async function spaceOfPrefix(db: Db, prefix: string): Promise<{ blocked: SpaceBlocked | undefined; run: <T>(work: (tx: Tx) => Promise<T>) => Promise<T> } | undefined> {
  const [found] = await db
    .select({ id: spaces.id, name: spaces.name, blockedAt: spaces.blockedAt })
    .from(spacePrefixes)
    .innerJoin(spaces, eq(spaces.id, spacePrefixes.spaceId))
    .where(eq(spacePrefixes.prefix, prefix.trim().toUpperCase()));
  return found && { blocked: found.blockedAt ? new SpaceBlocked(found.name) : undefined, run: (work) => inSpace(db, found.id, work) };
}

// The space that a CI run proved the repository for, by GitHub's id. Only one space can (RULARK-053).
export async function spaceOfRepository(db: Db, githubId: number): Promise<number | undefined> {
  const [found] = await db.select({ id: spaceRepositories.spaceId }).from(spaceRepositories).where(eq(spaceRepositories.githubId, githubId)).limit(1);
  return found?.id;
}

// The only place that knows where a space is. The role cannot read the shared tables, and the setting shows it the rows of this
// space alone (ADR 0005). All three end with the transaction.
// While the deletion of the space is scheduled, the transaction is read-only, so no action can forget to refuse (RULARK-055).
// The lock makes a deletion wait for the writes that are running, and every later one see it.
export async function inSpace<T>(db: Db, space: number, work: (tx: Tx) => Promise<T>): Promise<T> {
  const schema = `space_${space}`;
  let frozen: Date | null = null;
  try {
    return await atomically(db, async (tx) => {
      // Before the role, which does not reach the shared tables.
      const [own] = await tx.select({ deletesAt: spaces.deletesAt }).from(spaces).where(eq(spaces.id, space)).for("share");
      await tx.execute(sql`select set_config('role', 'rulark_space', true), set_config('search_path', ${schema}, true), set_config('rulark.space', ${schema}, true)`);
      frozen = own?.deletesAt ?? null;
      if (frozen) await tx.execute(sql`set transaction read only`);
      return work(tx);
    });
  } catch (error) {
    // 25006: a write in a read-only transaction.
    if (frozen && error instanceof DrizzleQueryError && (error.cause as { code?: string } | undefined)?.code === "25006") throw new SpaceFrozen(frozen);
    throw error;
  }
}

// Who cancelled the last deletion of the space.
async function lastCancel(db: Db, space: number): Promise<{ by: string; at: Date } | null> {
  const [found] = await db.select({ by: spaces.deletionCanceledBy, at: spaces.deletionCanceledAt }).from(spaces).where(eq(spaces.id, space));
  return found?.by && found.at ? { by: found.by, at: found.at } : null;
}
