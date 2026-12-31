// The spaces of a Rulark on PostgreSQL.
import { and, asc, DrizzleQueryError, eq, inArray, sql } from "drizzle-orm";
import { atomically, type Db } from "../db/client";
import { productMembers, productRoles, spaceMembers, spacePrefixes, spaceRoles, spaces } from "../db/schema";
import type { Access } from "./access";
import type { InstanceData } from "./account";
import { eraseSpace } from "./erase-space";
import { SpaceFrozen } from "./frozen";
import type { MemberLimit } from "./limits";
import { NoSpace, SpaceBlocked } from "./no-space";
import { type Entered, everything, memberRequests, NotInSpace, type Person, type Reach, reachThrough, type SaveEvidence, type SpaceRef, type SpaceRow, type Visited, visitRequests, type Wanted } from "./reach";
import type { Role } from "./roles";
import type { Origin, Tx } from "./rules";
import { type Encryption, textsOf } from "./texts";

// via: where the request comes from, which every action records.
// preferred: the space the person chose last, which may not be theirs anymore.
export function reachOf(db: Db, person: Person, via: Origin, encryption?: Encryption, preferred?: number, memberLimit?: MemberLimit, instance?: InstanceData): Reach {
  return reachesOf(db, person, encryption, preferred, undefined, memberLimit, instance)(via);
}

// The same, for a request whose actions come in different ways: over MCP, each tool call declares its own. All of them share the
// request's one database connection.
// only: for an agent, the only spaces it reaches, among those of the person.
export function reachesOf(db: Db, person: Person, encryption?: Encryption, preferred?: number, only?: readonly number[], memberLimit?: MemberLimit, instance?: InstanceData): (via: Origin) => Reach {
  // On Workers a request has one database connection. Its transactions take turns, or two of them would share a space.
  let last: Promise<unknown> = Promise.resolve();
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => {
    const result = last.then(run, run);
    last = result.catch(() => {});
    return result;
  };
  const visited = (id: number): Visited => ({ db, memberLimit, instance, inSpace: (work) => inSpace(db, id, work), erase: () => eraseSpace(db, id) });
  return reachThrough(
    {
      enter: (wanted, via, name, args) =>
        inTurn(async () => {
          const space = person.userId === null ? { ...(await firstSpace(db)), access: everything, blocked: false, byPrefix: false } : await spaceOf(db, person.userId, { preferred, only, ...wanted });
          if (wanted.id !== undefined && space?.id !== wanted.id) throw new NotInSpace();
          if (space === undefined) throw new NoSpace();
          if (space.blocked) throw new SpaceBlocked(space.name);
          const at: Entered = { ...visited(space.id), ...space, person, via, texts: () => textsOf(db, space.id, space.textKey, encryption) };
          return (memberRequests[name] as (at: Entered, ...rest: unknown[]) => Promise<never>)(at, ...args(space.byPrefix));
        }) as never,
      // The tables of the invites say which space an invite is of.
      visit: (through, name, ...args) => inTurn(() => (visitRequests[name] as (at: Visited, ...rest: unknown[]) => Promise<never>)(visited("id" in through ? through.id : 0), ...args)) as never,
      shared: (work) => inTurn(() => work(db)),
      list: () => inTurn(async () => (person.userId === null ? [] : listSpaces(db, person.userId, only))),
      create: (name, userId) => inTurn(() => createSpace(db, name, userId)),
    },
    person,
  );
}

const FIRST_SPACE = 1;

async function firstSpace(db: Db): Promise<Omit<SpaceRow, "blocked">> {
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

const among = (only: readonly number[] | undefined) => only && inArray(spaceMembers.spaceId, [...only]);

// The access is read on every request, so a change to it holds from the next one.
async function spaceOf(db: Db, userId: string, { id, prefix, preferred, only }: Wanted & { preferred?: number; only?: readonly number[] }): Promise<(SpaceRow & { access: Access; byPrefix: boolean }) | undefined> {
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

export const saveEvidenceIn =
  (db: Db): SaveEvidence =>
  async (prefix, source, report) => {
    const [found] = await db
      .select({ id: spaces.id, name: spaces.name, blockedAt: spaces.blockedAt })
      .from(spacePrefixes)
      .innerJoin(spaces, eq(spaces.id, spacePrefixes.spaceId))
      .where(eq(spacePrefixes.prefix, prefix.trim().toUpperCase()));
    if (!found) return undefined;
    const at: Visited = { db, inSpace: (work) => inSpace(db, found.id, work), erase: () => eraseSpace(db, found.id) };
    return visitRequests.saveEvidence(at, { name: found.name, blocked: found.blockedAt !== null }, prefix, source, report);
  };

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
