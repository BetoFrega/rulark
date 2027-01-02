import { and, eq, or, type SQL, sql } from "drizzle-orm";
import { products } from "#space-tables";
import { among } from "#store";
import type { Role } from "./roles";
import type { SpaceDb } from "./texts";

// What one person reaches in a space, and as what.
export interface Access {
  // The roles on the space, which hold for every product the person sees.
  roles: ReadonlySet<Role>;
  // Whether they are in the whole space, or only in the products below.
  whole: boolean;
  // The products they were included in, by id, with the roles they have on that product alone.
  products: ReadonlyMap<number, ReadonlySet<Role>>;
}

// The roles of a person in the product with this prefix. In one they do not see, as in one that does not exist, and without a
// prefix, these are the roles on the space.
export type RolesIn = (prefix?: string) => ReadonlySet<Role>;

// Which products the person sees (RULARK-042), as a condition on the table products; undefined for all of them.
export function visibleTo({ roles, whole, products: included }: Access): SQL | undefined {
  if (roles.has("administers")) return undefined;
  return or(among(products.id, [...included.keys()]), whole ? eq(products.restricted, false) : sql`false`);
}

// The same condition for a member listed to someone else, whose access is not loaded as an Access.
export function memberSees(
  { whole, roles: own, products: included }: { whole: boolean; roles: { role: Role }[]; products: { product: { prefix: string } }[] },
  { prefix, restricted }: { prefix: string; restricted: boolean },
): boolean {
  return own.some((r) => r.role === "administers") || (whole && !restricted) || included.some((p) => p.product.prefix === prefix);
}

// The same roles as data, which a request can carry.
export interface Roles {
  space: ReadonlySet<Role>;
  // By prefix, those on the space included, where the person has roles on the product alone.
  products: ReadonlyMap<string, ReadonlySet<Role>>;
}

export const rolesInOf =
  ({ space, products: own }: Roles): RolesIn =>
  (prefix) =>
    own.get(prefix?.trim().toUpperCase() ?? "") ?? space;

export async function rolesByProduct(q: SpaceDb, access: Access): Promise<Roles> {
  const withRoles = [...access.products].filter(([, own]) => own.size > 0).map(([id]) => id);
  const rows = withRoles.length === 0 ? [] : await q.select({ id: products.id, prefix: products.prefix }).from(products).where(among(products.id, withRoles));
  return { space: access.roles, products: new Map(rows.map(({ id, prefix }) => [prefix, new Set([...access.roles, ...access.products.get(id)!])])) };
}

export async function seesProduct(q: SpaceDb, prefix: string): Promise<boolean> {
  const [found] = await q.select({ id: products.id }).from(products).where(and(eq(products.prefix, prefix.trim().toUpperCase()), q.visible));
  return found !== undefined;
}
