import { and, arrayContained, arrayContains, asc, eq, isNull, not, notInArray, or, type SQL, sql } from "drizzle-orm";
import { atomically, type Db } from "../db/client";
import { now } from "#store";
import { SpaceFrozen } from "./frozen";
import { SpaceBlocked } from "./no-space";
import { agentSpaces, productMembers, productRoles, spaceInvites, spaceMembers, spaceRoles, spaces, users } from "../db/schema";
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

export const loginOf = sql<string>`coalesce(${users.githubLogin}, ${users.name})`;

export async function listMembers(q: Db | Tx, space: number): Promise<SpaceMember[]> {
  const rows = await q
    .select({ userId: users.id, login: loginOf, whole: spaceMembers.whole, role: { role: spaceRoles.role, givenBy: spaceRoles.givenBy, givenAt: spaceRoles.givenAt } })
    .from(spaceMembers)
    .innerJoin(users, eq(users.id, spaceMembers.userId))
    .leftJoin(spaceRoles, and(eq(spaceRoles.spaceId, spaceMembers.spaceId), eq(spaceRoles.userId, spaceMembers.userId)))
    .where(eq(spaceMembers.spaceId, space))
    .orderBy(asc(sql`lower(${loginOf})`), asc(users.id));
  const included = await q
    .select({ userId: productMembers.userId, id: productMembers.productId, role: { role: productRoles.role, givenBy: productRoles.givenBy, givenAt: productRoles.givenAt } })
    .from(productMembers)
    .leftJoin(productRoles, and(eq(productRoles.spaceId, productMembers.spaceId), eq(productRoles.userId, productMembers.userId), eq(productRoles.productId, productMembers.productId)))
    .where(eq(productMembers.spaceId, space));
  const includedOf = Map.groupBy(included, (r) => r.userId);
  return [...Map.groupBy(rows, (r) => r.userId).values()].map((own) => {
    const { userId, login, whole } = own[0]!;
    const products = [...Map.groupBy(includedOf.get(userId) ?? [], (r) => r.id)].map(([id, inProduct]) => ({ id, roles: inProduct.flatMap((r) => r.role ?? []) }));
    return { userId, login, whole, roles: own.flatMap((r) => r.role ?? []), products };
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
async function changeSpace<T>(db: Db, space: number, work: (tx: Tx, locked: LockedSpace) => Promise<T>, evenFrozen = false): Promise<T> {
  return atomically(db, async (tx) => {
    const [locked] = await tx.select({ name: spaces.name, deletesAt: spaces.deletesAt, blockedAt: spaces.blockedAt }).from(spaces).where(eq(spaces.id, space)).for("update");
    if (locked!.blockedAt) throw new SpaceBlocked(locked!.name);
    if (locked!.deletesAt && !evenFrozen) throw new SpaceFrozen(locked!.deletesAt);
    return work(tx, { ...locked!, members: await listMembers(tx, space) });
  });
}

// Runs a change that only a person who administers the space can make or, for a change to these products alone, who administers
// each of them. by: the user id of who asks, or null on the Node entries, where nobody signs in.
export async function administer<T>(db: Db, space: number, { by, action, products = null, evenFrozen }: { by: string | null; action: string; products?: number[] | null; evenFrozen?: boolean }, work: (tx: Tx, locked: LockedSpace) => Promise<T>): Promise<T> {
  return changeSpace(db, space, async (tx, locked) => {
    if (by !== null && !locked.members.some((m) => m.userId === by && administersAll(m, products))) throw new MissingRole(missingRoleText(["administers"], action));
    return work(tx, locked);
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
      await closeInvitesOf(tx, space, member, still.length === 0 ? undefined : or(isNull(spaceInvites.productIds), not(arrayContained(spaceInvites.productIds, still))));
    }
    const own = and(eq(spaceRoles.spaceId, space), eq(spaceRoles.userId, member.userId));
    await tx.delete(spaceRoles).where(and(own, notInArray(spaceRoles.role, input.roles)));
    if (input.roles.length > 0) {
      await tx.insert(spaceRoles).values(input.roles.map((role) => ({ spaceId: space, userId: member.userId, role, givenBy: input.by.login }))).onConflictDoNothing();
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
  return administer(db, space, { by: input.by.userId, action: "change who is in a product", products: [product] }, async (tx, { members }) => {
    const member = findMember(members, input.member);
    refuseStale(member, member.products.find((p) => p.id === product)?.roles ?? null, input.shown);
    if (!roles?.includes("administers") && !administers(member)) await closeInvitesOf(tx, space, member, arrayContains(spaceInvites.productIds, [product]));
    if (roles === null) {
      if (!member.whole && member.products.every((p) => p.id === product)) {
        await deleteMember(tx, space, member);
        return { stays: false, login: member.login };
      }
      await tx.delete(productMembers).where(and(eq(productMembers.spaceId, space), eq(productMembers.userId, member.userId), eq(productMembers.productId, product)));
      return { stays: true, login: member.login };
    }
    await tx
      .delete(productRoles)
      .where(and(eq(productRoles.spaceId, space), eq(productRoles.userId, member.userId), eq(productRoles.productId, product), notInArray(productRoles.role, roles)));
    await includeInProducts(tx, { space, userId: member.userId, products: [product], roles, givenBy: input.by.login });
    return { stays: true, login: member.login };
  });
}

// Adds to what the person has. A role they had still says who gave it first, and when.
export async function includeInProducts(tx: Tx, { space, userId, products, roles, givenBy }: { space: number; userId: string; products: number[]; roles: Role[]; givenBy: string }): Promise<void> {
  const rows = products.map((productId) => ({ spaceId: space, userId, productId }));
  if (rows.length > 0) await tx.insert(productMembers).values(rows).onConflictDoNothing();
  const given = rows.flatMap((row) => roles.map((role) => ({ ...row, role, givenBy })));
  if (given.length > 0) await tx.insert(productRoles).values(given).onConflictDoNothing();
}

// null: the person is not included in the product.
function refuseStale({ login }: SpaceMember, now: GivenRole[] | null, shown: Role[] | null): void {
  const same = now === null || shown === null ? now === shown : now.length === shown.length && now.every((r) => shown.includes(r.role));
  if (!same) throw new InvalidMember(`Nothing was changed: the roles of ${login} changed after you opened this page. Check them, then save again.`);
}

// Takes a person out of the space. What they did there keeps their login. Returns that login.
export async function removeMember(db: Db, space: number, input: { member: string; by: string }): Promise<string> {
  return administer(db, space, { by: input.by, action: "remove a person" }, async (tx, { members }) => {
    const member = findMember(members, input.member);
    if (isLastAdministrator(member, members)) throw new InvalidMember(lastAdministratorText(member));
    await deleteMember(tx, space, member);
    return member.login;
  });
}

// Returns the name of the space that the person left.
export async function leaveSpace(db: Db, space: number, person: string): Promise<string> {
  return changeSpace(db, space, async (tx, { name, members }) => {
    const member = findMember(members, person);
    if (isLastAdministrator(member, members)) {
      throw new InvalidMember("You did not leave: nobody else has the Administers role. Make someone else an administrator first, or delete the space.");
    }
    await deleteMember(tx, space, member);
    return name;
  });
}

function findMember(members: SpaceMember[], userId: string): SpaceMember {
  const member = members.find((m) => m.userId === userId);
  if (!member) throw notAMember();
  return member;
}

export const notAMember = () => new InvalidMember("This person is not a member of the space.");

function isLastAdministrator(member: SpaceMember, members: SpaceMember[]): boolean {
  return administers(member) && members.filter(administers).length === 1;
}

function lastAdministratorText({ login }: SpaceMember): string {
  return `${login} is the only person with the Administers role. Give it to someone else first, or delete the space.`;
}

// Their roles go with them.
async function deleteMember(tx: Tx, space: number, member: SpaceMember): Promise<void> {
  await closeInvitesOf(tx, space, member);
  // A person who comes back ticks the space again for each agent (RULARK-029).
  await tx.delete(agentSpaces).where(and(eq(agentSpaces.spaceId, space), eq(agentSpaces.userId, member.userId)));
  await tx.delete(spaceMembers).where(and(eq(spaceMembers.spaceId, space), eq(spaceMembers.userId, member.userId)));
}

// Whoever stops administering the space, or a product, could otherwise take their place or their role back with the link of an
// invite they made. which: closes only those.
async function closeInvitesOf(tx: Tx, space: number, { userId }: SpaceMember, which?: SQL): Promise<void> {
  await tx
    .update(spaceInvites)
    .set({ closedAt: now(), email: null })
    .where(and(eq(spaceInvites.spaceId, space), eq(spaceInvites.invitedBy, userId), isNull(spaceInvites.closedAt), which));
}
