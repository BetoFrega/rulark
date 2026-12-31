import { asc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { spaceTables } from "#members";
import { spaces } from "#shared-tables";
import { products } from "#space-tables";
import { type Access, rolesByProduct, seesProduct, visibleTo } from "./access";
import type { InstanceData } from "./account";
import { askDeletion, cancelDeletion, type Confirmed, confirmDeletion, type DeletionLink, type LinkKind, readDeletionLink } from "./deletion";
import { acceptInvite, cancelInvite, eraseInviteAddresses, type Invitation, listInvites, makeInvite, type OpenInvite, readInvitation } from "./invites";
import type { MemberLimit, SpaceLimit } from "./limits";
import { administer, type GivenRole, InvalidMember, leaveSpace, listMembers, notAMember, removeMember, setProductRoles, setRoles, type SpaceMember } from "./members";
import { SpaceBlocked } from "./no-space";
import { acceptEvidence, type Product, sendsEvidence } from "./products";
import { type Role, roles } from "./roles";
import type { Origin, Tx } from "./rules";
import { type Call, type Calls, calls, perform, spaceActions } from "./space-actions";
import { validSpaceName } from "./space-name";
import { type ReportSource, saveStatusReport, type StatusReport } from "./status-report";
import { type Texts, viewOf } from "./texts";

// Who a request speaks for. userId is null on the local entries, where nobody signs in and all work is in the first space.
export interface Person {
  login: string;
  userId: string | null;
}

export interface SpaceRef {
  id: number;
  name: string;
}

// Runs one action on one space, in one transaction, as (space) => space.getRule(id).
export type Run = <T>(ask: (space: Calls) => Call<T>) => Promise<T>;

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
    ask(space: number, input: { kind: LinkKind; typedName?: string }): Promise<{ token: string; name: string; email: string }>;
    read(token: string): Promise<DeletionLink>;
    confirm(token: string): Promise<Confirmed>;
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
export class NotInSpace extends InvalidMember {
  constructor() {
    super("Nothing was changed: you are not a member of the space that this page was for.");
  }
}

// A space, as what the spaces share says of it. textKey: see spaces in src/db/schema.ts.
export interface SpaceRow {
  id: number;
  name: string;
  textKey: string | null;
  blocked: boolean;
  deletesAt: Date | null;
}

// Where a request on a space runs. db: what the spaces share, which also leads to the tables of this one.
export interface Visited {
  db: Db;
  memberLimit?: MemberLimit;
  instance?: InstanceData;
  // One transaction on the tables of the space.
  inSpace: <T>(work: (tx: Tx) => Promise<T>) => Promise<T>;
  // Erases it, once its deletion is due.
  erase: () => Promise<void>;
}

// The same, for a person who is in the space.
export interface Entered extends Visited, SpaceRow {
  person: Person;
  via: Origin;
  access: Access;
  texts: () => Promise<Texts>;
}

const signedIn = ({ userId }: Person): string => {
  if (userId === null) throw new InvalidMember("Nobody signs in to this Rulark, so nobody can create, join or leave a space.");
  return userId;
};

// What a person asks of a space they are in. The arguments and the answers are only data, so that a request can carry them.
export const memberRequests = {
  // prefix: the product that led to this space. Without an answer, the person does not see it.
  act: async ({ inSpace, texts, access, person, via, id, name, deletesAt }: Entered, prefix: string | undefined, call: Call<unknown>): Promise<{ answer: unknown } | undefined> => {
    const ownTexts = await texts();
    return inSpace(async (plain) => {
      const tx = viewOf(plain, { texts: ownTexts, visible: visibleTo(access) });
      if (prefix !== undefined && tx.visible && !(await seesProduct(tx, prefix))) return undefined;
      const roles = await rolesByProduct(tx, access);
      return { answer: await perform(spaceActions(tx, { id, name, deletesAt }, { login: person.login, via, roles }), call) };
    });
  },
  rename: ({ db, id, person }: Entered, name: string) =>
    administer(db, id, { by: person.userId, action: "rename the space" }, async (_tx, _locked, { shared }) => {
      await shared.update(spaces).set({ name: validSpaceName(name) }).where(eq(spaces.id, id));
    }),
  listMembers: (at: Entered) => memberList(at),
  setRoles: ({ db, id, person }: Entered, member: string, change: { roles: Role[]; shown: Role[] }) => setRoles(db, id, { member, ...change, by: person }),
  setProductRoles: async (at: Entered, member: string, prefix: string, change: { roles: Role[] | null; shown: Role[] | null }) => {
    const { db, id, person } = at;
    const seen = await seenProducts(at);
    const [product] = productIds(seen, [prefix]);
    if (!(await listMembers(spaceTables(db), id, db)).filter(seesMember(seen, person)).some((m) => m.userId === member)) throw notAMember();
    return setProductRoles(db, id, { member, product: product!, ...change, by: person });
  },
  removeMember: ({ db, id, person }: Entered, member: string) => removeMember(db, id, { member, by: signedIn(person) }),
  leave: ({ db, id, person }: Entered) => leaveSpace(db, id, signedIn(person)),
  invite: async (at: Entered, { products, ...input }: { roles: Role[]; products: string[] | null; email: string | null }) =>
    makeInvite(at.db, at.id, { ...input, products: products && productIds(await seenProducts(at), products), by: signedIn(at.person) }),
  cancelInvite: ({ db, id, person }: Entered, invite: number) => cancelInvite(db, id, { invite, by: signedIn(person) }),
  askDeletion: ({ db, id, person, instance }: Entered, input: { kind: LinkKind; typedName?: string }) => askDeletion(db, id, { ...input, by: signedIn(person) }, instance),
  cancelDeletion: ({ db, id, person }: Entered) => cancelDeletion(db, id, signedIn(person)),
};

// What reaches a space without being in it: an invite, a link to delete it, which its administrator may have left meanwhile,
// the CI of a repository and the daily run.
export const visitRequests = {
  readInvitation: ({ db, memberLimit }: Visited, token: string, userId: string) => readInvitation(db, token, userId, memberLimit),
  acceptInvite: ({ db, memberLimit }: Visited, token: string, userId: string) => acceptInvite(db, token, userId, memberLimit),
  confirmDeletion: async ({ db, instance, erase }: Visited, token: string, userId: string): Promise<Confirmed> => {
    const confirmed = await confirmDeletion(db, token, userId, instance);
    if (confirmed.deletesAt) return confirmed;
    // A failure leaves the space due, and the next run erases it.
    return erase().then(
      () => confirmed,
      (failure: unknown) => ({ ...confirmed, failure }),
    );
  },
  eraseInviteAddresses: ({ db }: Visited, madeBy: Date) => eraseInviteAddresses(db, madeBy),
  // Undefined when the repository is not connected to the product. Only a connected one learns that the space is blocked, and its
  // name. It is refused before it claims the repository, which would then be closed to every other space.
  saveEvidence: ({ inSpace }: Visited, space: Pick<SpaceRow, "name" | "blocked">, prefix: string, source: Omit<ReportSource, "product">, report: StatusReport) =>
    inSpace(async (tx) => {
      const from = { githubId: source.repositoryId, name: source.repository };
      if (space.blocked) {
        if (await sendsEvidence(tx, prefix, from)) throw new SpaceBlocked(space.name);
        return undefined;
      }
      const product = await acceptEvidence(tx, prefix, from);
      return product && saveStatusReport(tx, { product, ...source }, report);
    }),
};

type Rest<F> = F extends (at: never, ...rest: infer R) => unknown ? R : never;
type Answer<F> = F extends (...args: never[]) => infer R ? Promise<Awaited<R>> : never;
export type MemberRequest = keyof typeof memberRequests;
export type VisitRequest = keyof typeof visitRequests;

// The space with this id, or the one that has the product with this prefix, or else the one the person chose last or their first,
// leaving a blocked one for last.
export interface Wanted {
  id?: number;
  prefix?: string;
}

// How requests get to the spaces of one person.
export interface Spaces {
  // Throws NoSpace, or SpaceBlocked, when the person reaches none. byPrefix: tells the request whether the prefix led to the space.
  enter<K extends MemberRequest>(wanted: Wanted, via: Origin, name: K, args: (byPrefix: boolean) => Rest<(typeof memberRequests)[K]>): Answer<(typeof memberRequests)[K]>;
  // through: what leads to the space, when the request does not say which one.
  visit<K extends VisitRequest>(through: { id: number } | { invite: string }, name: K, ...args: Rest<(typeof visitRequests)[K]>): Answer<(typeof visitRequests)[K]>;
  // Runs a query on what the spaces share.
  shared<T>(work: (db: Db) => Promise<T>): Promise<T>;
  list(): Promise<SpaceRef[]>;
  create(name: string, userId: string): Promise<number>;
}

export function reachThrough(spaces: Spaces, person: Person): (via: Origin) => Reach {
  return (via) => {
    const runIn = (wanted: Wanted): Run => async (ask) => {
      const call = ask(calls);
      const found = await spaces.enter(wanted, via, "act", (byPrefix) => [byPrefix ? wanted.prefix : undefined, call]);
      return (found ?? (await spaces.enter({}, via, "act", () => [undefined, call])))!.answer as never;
    };
    const ask = <K extends MemberRequest>(id: number | undefined, name: K, ...args: Rest<(typeof memberRequests)[K]>) => spaces.enter({ id }, via, name, () => args);
    return {
      at: (prefix) => runIn({ prefix }),
      own: runIn({}),
      in: (id) => runIn({ id }),
      spaces: {
        list: () => spaces.list(),
        create: async (typed) => spaces.create(validSpaceName(typed), signedIn(person)),
        rename: (space, typed) => ask(space, "rename", typed),
      },
      members: {
        list: (space) => ask(space, "listMembers"),
        setRoles: (space, member, change) => ask(space, "setRoles", member, change),
        setProductRoles: (space, member, product, change) => ask(space, "setProductRoles", member, product, change),
        remove: (space, member) => ask(space, "removeMember", member),
        leave: (space) => ask(space, "leave"),
        invite: (space, input) => ask(space, "invite", input),
        cancelInvite: (space, invite) => ask(space, "cancelInvite", invite),
      },
      deletion: {
        ask: (space, input) => ask(space, "askDeletion", input),
        read: (token) => spaces.shared(async (db) => readDeletionLink(db, token, signedIn(person))),
        confirm: async (token) => {
          const { space } = await spaces.shared(async (db) => readDeletionLink(db, token, signedIn(person)));
          return spaces.visit({ id: space }, "confirmDeletion", token, signedIn(person));
        },
        cancel: (space) => ask(space, "cancelDeletion"),
      },
      invitation: (token) => ({
        read: async () => spaces.visit({ invite: token }, "readInvitation", token, signedIn(person)),
        accept: async () => spaces.visit({ invite: token }, "acceptInvite", token, signedIn(person)),
      }),
    };
  };
}

type SeenProduct = SpaceProduct & { id: number };

function seenProducts({ access, inSpace }: Entered): Promise<SeenProduct[]> {
  return inSpace((tx) => tx.select({ id: products.id, name: products.name, prefix: products.prefix, restricted: products.restricted }).from(products).where(visibleTo(access)).orderBy(asc(sql`lower(${products.name})`), asc(products.prefix)));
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

async function memberList(at: Entered): Promise<MemberList> {
  const { db, person, memberLimit, ...space } = at;
  const { roles, products: included } = space.access;
  const deletes = roles.has("administers");
  const frozen = space.deletesAt !== null;
  const administers = deletes && !frozen;
  const seen = await seenProducts(at);
  const administered = frozen ? [] : seen.filter(({ id }) => administers || included.get(id)?.has("administers"));
  const named = <T extends { id: number }>(own: T[]) => seen.flatMap(({ id, ...product }) => own.filter((o) => o.id === id).map((o) => ({ ...o, product })));
  const withoutId = (list: SeenProduct[]): SpaceProduct[] => list.map(({ name, prefix, restricted }) => ({ name, prefix, restricted }));
  const all = await listMembers(spaceTables(db), space.id, db);
  const members = all.filter(seesMember(seen, person)).map((m) => ({ ...m, products: named(m.products) }));
  const invites = administered.length === 0 && !administers ? [] : (await listInvites(spaceTables(db), space.id, db)).filter(({ productIds }) => administers || productIds?.every((id) => administered.some((p) => p.id === id)));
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
export const everything: Access = { roles: new Set(roles), whole: true, products: new Map() };

// Who cancelled the last deletion of the space.
async function lastCancel(db: Db, space: number): Promise<{ by: string; at: Date } | null> {
  const [found] = await db.select({ by: spaces.deletionCanceledBy, at: spaces.deletionCanceledAt }).from(spaces).where(eq(spaces.id, space));
  return found?.by && found.at ? { by: found.by, at: found.at } : null;
}

// Stores what the CI of a repository reports of the product with this prefix, whichever space has it. Undefined when no space
// does, or when the repository is not connected to it.
export type SaveEvidence = (prefix: string, source: Omit<ReportSource, "product">, report: StatusReport) => Promise<string[] | undefined>;
