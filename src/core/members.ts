import { and, eq, isNull, not, notInArray, or, type SQL } from "drizzle-orm";
import type { Db } from "../db/client";
import { changing, type Change, invitesOnlyWithin, invitesWith, leaveDirectory, ofSpace, peopleById, productMembers, productRoles, sameSpace, spaceColumn, spaceInvites, spaceMembers, spaceRoles } from "#members";
import { agentSpaces, spaces } from "#shared-tables";
import { inChunks, lockRows, now } from "#store";
import { SpaceFrozen } from "./frozen";
import { SpaceBlocked } from "./no-space";
import { missingRoleText, MissingRole, type Role } from "./roles";
import type { Tx } from "./rules";

export interface GivenRole {
  role: Role;
  // Null for a role from before Rulark had roles, when every member could do everything.
  givenBy: string | null;
  givenAt: Date;
}

export interface SpaceMember {
  userId: string;
  login: string;
  // false: only in the products below.
  whole: boolean;
  // The roles on the space.
  roles: GivenRole[];
  // The products they were included in, by id, with the roles on that product alone.
  products: { id: number; roles: GivenRole[] }[];
}

export class InvalidMember extends Error {}

// q: the space's tables; shared: the shared ones, which are the same connection on PostgreSQL.
export async function listMembers(q: Db | Tx, space: number, shared: Db | Tx = q): Promise<SpaceMember[]> {
  const rows = await q
    .select({ userId: spaceMembers.userId, whole: spaceMembers.whole, role: { role: spaceRoles.role, givenBy: spaceRoles.givenBy, givenAt: spaceRoles.givenAt } })
    .from(spaceMembers)
    .leftJoin(spaceRoles, and(sameSpace(spaceRoles, spaceMembers), eq(spaceRoles.userId, spaceMembers.userId)))
    .where(ofSpace(spaceMembers, space));
  const included = await q
    .select({ userId: productMembers.userId, id: productMembers.productId, role: { role: productRoles.role, givenBy: productRoles.givenBy, givenAt: productRoles.givenAt } })
    .from(productMembers)
    .leftJoin(productRoles, and(sameSpace(productRoles, productMembers), eq(productRoles.userId, productMembers.userId), eq(productRoles.productId, productMembers.productId)))
    .where(ofSpace(productMembers, space));
  const ownOf = Map.groupBy(rows, (r) => r.userId);
  const includedOf = Map.groupBy(included, (r) => r.userId);
  return (await peopleById(shared, [...ownOf.keys()])).map(({ userId, login }) => {
    const own = ownOf.get(userId)!;
    const products = [...Map.groupBy(includedOf.get(userId) ?? [], (r) => r.id)].map(([id, inProduct]) => ({ id, roles: inProduct.flatMap((r) => r.role ?? []) }));
    return { userId, login, whole: own[0]!.whole, roles: own.flatMap((r) => r.role ?? []), products };
  });
}

const administers = ({ roles }: { roles: GivenRole[] }) => roles.some((r) => r.role === "administers");

// Whether they administer the whole space or, when products are named, each of those.
function administersAll(member: SpaceMember, products: number[] | null): boolean {
  return administers(member) || (products !== null && products.length > 0 && products.every((id) => member.products.some((p) => p.id === id && administers(p))));
}

// A space during a change to its members, invites or roles.
interface LockedSpace {
  name: string;
  // Set while the deletion of the space is scheduled.
  deletesAt: Date | null;
  members: SpaceMember[];
}

// These changes run one at a time in a space, so two administrators cannot remove each other.
// evenFrozen: for what deletes the space or cancels that; every other change is refused while it is frozen.
async function changeSpace<T>(db: Db, space: number, work: (change: Change, locked: LockedSpace) => Promise<T>, evenFrozen = false): Promise<T> {
  return changing(db, space, async (change) => {
    const { tx, shared } = change;
    const [locked] = await lockRows(shared.select({ name: spaces.name, deletesAt: spaces.deletesAt, blockedAt: spaces.blockedAt }).from(spaces).where(eq(spaces.id, space)), "update");
    if (locked!.blockedAt) throw new SpaceBlocked(locked!.name);
    if (locked!.deletesAt && !evenFrozen) throw new SpaceFrozen(locked!.deletesAt);
    return work(change, { ...locked!, members: await listMembers(tx, space, shared) });
  });
}

// Runs a change that only a person who administers the space can make or, for a change to these products alone, who administers
// each of them. by: the user id of who asks, or null on the local entries, where nobody signs in.
export async function administer<T>(db: Db, space: number, { by, action, products = null, evenFrozen }: { by: string | null; action: string; products?: number[] | null; evenFrozen?: boolean }, work: (tx: Tx, locked: LockedSpace, change: Change) => Promise<T>): Promise<T> {
  return changeSpace(db, space, async (change, locked) => {
    if (by !== null && !locked.members.some((m) => m.userId === by && administersAll(m, products))) throw new MissingRole(missingRoleText(["administers"], action));
    return work(change.tx, locked, change);
  }, evenFrozen);
}

// Leaves the member with exactly these roles. A role they keep still says who gave it first, and when.
// shown: the roles on the page the person acted from, so a change someone else made meanwhile is not undone unseen.
export async function setRoles(db: Db, space: number, input: { member: string; roles: Role[]; shown: Role[]; by: { login: string; userId: string | null } }): Promise<void> {
  await administer(db, space, { by: input.by.userId, action: "change roles" }, async (tx, { members }) => {
    const member = findMember(members, input.member);
    if (!member.whole) throw new InvalidMember(`${member.login} is only in some products of this space. Give them roles there, or invite them to the whole space.`);
    refuseStale(member, member.roles, input.shown);
    if (!input.roles.includes("administers") && isLastAdministrator(member, members)) throw new InvalidMember(lastAdministratorText(member));
    // Who also administers some products keeps the invites to those alone, which they can still make.
    if (administers(member) && !input.roles.includes("administers")) {
      const still = member.products.filter((p) => p.roles.some((r) => r.role === "administers")).map((p) => p.id);
      await closeInvitesOf(tx, space, member, still.length === 0 ? undefined : or(isNull(spaceInvites.productIds), not(invitesOnlyWithin(still))));
    }
    const own = and(ofSpace(spaceRoles, space), eq(spaceRoles.userId, member.userId));
    await tx.delete(spaceRoles).where(and(own, notInArray(spaceRoles.role, input.roles)));
    if (input.roles.length > 0) {
      await tx.insert(spaceRoles).values(input.roles.map((role) => ({ ...spaceColumn(space), userId: member.userId, role, givenBy: input.by.login }))).onConflictDoNothing();
    }
  });
}

// Leaves the member included in the product with exactly these roles on it, or not included, with null. shown: as above. Returns
// whether they are still in the space: who is only in some products leaves it with the last one.
export async function setProductRoles(
  db: Db,
  space: number,
  input: { member: string; product: number; roles: Role[] | null; shown: Role[] | null; by: { login: string; userId: string | null } },
): Promise<{ stays: boolean; login: string }> {
  const { product, roles } = input;
  return administer(db, space, { by: input.by.userId, action: "change who is in a product", products: [product] }, async (tx, { members }, change) => {
    const member = findMember(members, input.member);
    refuseStale(member, member.products.find((p) => p.id === product)?.roles ?? null, input.shown);
    if (!roles?.includes("administers") && !administers(member)) await closeInvitesOf(tx, space, member, invitesWith(product));
    if (roles === null) {
      if (!member.whole && member.products.every((p) => p.id === product)) {
        await deleteMember(db, change, space, member);
        return { stays: false, login: member.login };
      }
      await tx.delete(productMembers).where(and(ofSpace(productMembers, space), eq(productMembers.userId, member.userId), eq(productMembers.productId, product)));
      return { stays: true, login: member.login };
    }
    await tx
      .delete(productRoles)
      .where(and(ofSpace(productRoles, space), eq(productRoles.userId, member.userId), eq(productRoles.productId, product), notInArray(productRoles.role, roles)));
    await includeInProducts(tx, { space, userId: member.userId, products: [product], roles, givenBy: input.by.login });
    return { stays: true, login: member.login };
  });
}

// Adds to what the person has. A role they had still says who gave it first, and when.
export async function includeInProducts(tx: Tx, { space, userId, products, roles, givenBy }: { space: number; userId: string; products: number[]; roles: Role[]; givenBy: string }): Promise<void> {
  const rows = products.map((productId) => ({ ...spaceColumn(space), userId, productId }));
  for (const some of inChunks(rows)) await tx.insert(productMembers).values(some).onConflictDoNothing();
  const given = rows.flatMap((row) => roles.map((role) => ({ ...row, role, givenBy })));
  for (const some of inChunks(given)) await tx.insert(productRoles).values(some).onConflictDoNothing();
}

// null: the person is not included in the product.
function refuseStale({ login }: SpaceMember, now: GivenRole[] | null, shown: Role[] | null): void {
  const same = now === null || shown === null ? now === shown : now.length === shown.length && now.every((r) => shown.includes(r.role));
  if (!same) throw new InvalidMember(`Nothing was changed: the roles of ${login} changed after you opened this page. Check them, then save again.`);
}

// Takes a person out of the space. What they did there keeps their login. Returns that login.
export async function removeMember(db: Db, space: number, input: { member: string; by: string }): Promise<string> {
  return administer(db, space, { by: input.by, action: "remove a person" }, async (_tx, { members }, change) => {
    const member = findMember(members, input.member);
    if (isLastAdministrator(member, members)) throw new InvalidMember(lastAdministratorText(member));
    await deleteMember(db, change, space, member);
    return member.login;
  });
}

// Returns the name of the space that the person left.
export async function leaveSpace(db: Db, space: number, person: string): Promise<string> {
  return changeSpace(db, space, async (change, { name, members }) => {
    const member = findMember(members, person);
    if (isLastAdministrator(member, members)) {
      throw new InvalidMember("You did not leave: nobody else has the Administers role. Make someone else an administrator first, or delete the space.");
    }
    await deleteMember(db, change, space, member);
    return name;
  });
}

function findMember(members: SpaceMember[], userId: string): SpaceMember {
  const member = members.find((m) => m.userId === userId);
  if (!member) throw notAMember();
  return member;
}

export const notAMember = () => new InvalidMember("This person is not a member of the space.");

export function isLastAdministrator(member: Pick<SpaceMember, "roles">, members: Pick<SpaceMember, "roles">[]): boolean {
  return administers(member) && members.filter(administers).length === 1;
}

function lastAdministratorText({ login }: SpaceMember): string {
  return `${login} is the only person with the Administers role. Give it to someone else first, or delete the space.`;
}

// Their roles go with them. The agents lose the space before the person does, and the directory forgets them only after, so
// a change that stops halfway leaves less access, never more.
async function deleteMember(db: Db, { tx, shared, after }: Change, space: number, member: SpaceMember): Promise<void> {
  await closeInvitesOf(tx, space, member);
  // A person who comes back ticks the space again for each agent (RULARK-029).
  await shared.delete(agentSpaces).where(and(eq(agentSpaces.spaceId, space), eq(agentSpaces.userId, member.userId)));
  await tx.delete(spaceMembers).where(and(ofSpace(spaceMembers, space), eq(spaceMembers.userId, member.userId)));
  after(() => leaveDirectory(db, space, member.userId));
}

// Whoever stops administering the space, or a product, could otherwise take their place or their role back with the link of an
// invite they made. which: closes only those.
async function closeInvitesOf(tx: Tx, space: number, { userId }: SpaceMember, which?: SQL): Promise<void> {
  await tx
    .update(spaceInvites)
    .set({ closedAt: now(), email: null })
    .where(and(ofSpace(spaceInvites, space), eq(spaceInvites.invitedBy, userId), isNull(spaceInvites.closedAt), which));
}
