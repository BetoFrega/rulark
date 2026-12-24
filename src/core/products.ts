import { and, asc, count, eq, inArray, ne, or, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { formerPrefixes, products, rules } from "../db/schema";
import type { Tx } from "./rules";

export interface Product {
  name: string;
  // Starts the id of each of its Rules, as SHOP in SHOP-001. No other product of this Rulark has or had it.
  prefix: string;
}

export class InvalidProduct extends Error {
  // field: what to correct; undefined when the call names no product or one that does not exist.
  constructor(
    message: string,
    readonly field?: keyof Product,
  ) {
    super(message);
  }
}

const productColumns = { name: products.name, prefix: products.prefix };

export async function listProducts(q: Db | Tx): Promise<Product[]> {
  return q.select(productColumns).from(products).orderBy(asc(sql`lower(${products.name})`), asc(products.prefix));
}

export async function countRules(db: Db): Promise<Map<string, number>> {
  const counted = await db.select({ prefix: products.prefix, rules: count() }).from(rules).innerJoin(products, eq(products.id, rules.productId)).groupBy(products.prefix);
  return new Map(counted.map((p) => [p.prefix, p.rules]));
}

// Two products can have the same name; the prefix tells them apart.
export function productLabel(product: Product, all: Product[]): string {
  return all.some((p) => p.name === product.name && p.prefix !== product.prefix) ? `${product.name} (${product.prefix})` : product.name;
}

// The product a call names by its prefix. With lock, creating Rules in it, changing their sentences and changing its
// prefix run one at a time until the transaction ends.
export async function findProduct(q: Db | Tx, prefix: string | undefined, { lock = false } = {}): Promise<Product & { id: number }> {
  if (prefix?.trim()) {
    const query = q.select({ id: products.id, ...productColumns }).from(products).where(eq(products.prefix, prefix.trim().toUpperCase()));
    const [found] = await (lock ? query.for("update") : query);
    if (found) return found;
  }
  const known = (await listProducts(q)).map((p) => `${p.name} (${p.prefix})`).join(", ");
  throw new InvalidProduct(
    `${prefix?.trim() ? `No product has the prefix ${prefix.trim()}.` : "Say which product, by its prefix."} ${known ? `The products are: ${known}.` : "This Rulark has no product yet: register one first, with a name and a prefix."}`,
  );
}

export async function registerProduct(db: Db, input: Product): Promise<Product> {
  const product = { name: validName(input.name), prefix: validPrefix(input.prefix) };
  await db.transaction(async (tx) => {
    await lockProducts(tx);
    await refuseUsedPrefix(tx, product.prefix);
    await tx.insert(products).values(product);
  });
  return product;
}

// Fields left out keep their value. The prefix can change only before the first Rule, whose id starts with it.
export async function changeProduct(db: Db, prefix: string | undefined, change: Partial<Product>): Promise<Product> {
  return db.transaction(async (tx) => {
    await lockProducts(tx);
    const product = await findProduct(tx, prefix, { lock: true });
    const next = {
      name: change.name === undefined ? product.name : validName(change.name),
      prefix: change.prefix === undefined ? product.prefix : validPrefix(change.prefix),
    };
    if (next.prefix !== product.prefix) {
      const [rule] = await tx.select({ id: rules.id }).from(rules).where(eq(rules.productId, product.id)).limit(1);
      if (rule) throw new InvalidProduct(`${product.name} already has Rules, and links, pull requests and tests name them by ids that start with ${product.prefix}. The prefix stays.`, "prefix");
      await refuseUsedPrefix(tx, next.prefix, product.id);
      await tx.delete(formerPrefixes).where(eq(formerPrefixes.prefix, next.prefix));
      await tx.insert(formerPrefixes).values({ prefix: product.prefix, productId: product.id });
    }
    await tx.update(products).set(next).where(eq(products.id, product.id));
    return next;
  });
}

// Registering products and changing them run one at a time, so the checks see each other.
async function lockProducts(tx: Tx): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('products'))`);
}

async function refuseUsedPrefix(tx: Tx, prefix: string, except = 0): Promise<void> {
  const former = tx.select({ id: formerPrefixes.productId }).from(formerPrefixes).where(eq(formerPrefixes.prefix, prefix));
  const [holder] = await tx
    .select(productColumns)
    .from(products)
    .where(and(ne(products.id, except), or(eq(products.prefix, prefix), inArray(products.id, former))));
  if (holder) throw new InvalidProduct(`${holder.name} ${holder.prefix === prefix ? "has" : "once had"} the prefix ${prefix}. Choose another one.`, "prefix");
}

function validName(value: string): string {
  const name = value.trim();
  if (!name) throw new InvalidProduct("The name of the product must not be blank.", "name");
  return name;
}

function validPrefix(value: string): string {
  const prefix = value.trim().toUpperCase();
  if (!/^[A-Z]{2,10}$/.test(prefix)) throw new InvalidProduct("The prefix must have 2 to 10 letters from A to Z, such as SHOP.", "prefix");
  return prefix;
}
