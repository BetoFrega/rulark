import { and, asc, count, DrizzleQueryError, eq, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { formerPrefixes, productRepositories, products, rules, type WithdrawalLimit } from "../db/space-schema";
import type { Tx } from "./rules";
import { type SpaceDb, type SpaceTx, transaction } from "./texts";

export interface Product {
  name: string;
  // Starts the id of each of its Rules, as SHOP in SHOP-001. No other product of this Rulark has or had it.
  prefix: string;
}

export interface ConnectedRepository {
  // owner/name on GitHub.
  name: string;
  connectedBy: string;
  connectedAt: Date;
}

export interface CheckChoices {
  // A version older than the newest approved one passes with a warning instead of failing.
  checkPassesOlderVersions: boolean;
  // A pull request that declares no Rule version fails instead of passing.
  checkFailsWithoutRule: boolean;
}

// A restricted product is seen only by the people included in it and by whoever administers the whole space.
export type ProductWithRepository = Product & { restricted: boolean; withdrawUntil: WithdrawalLimit; repository: ConnectedRepository | null };

export class InvalidProduct extends Error {
  // field: what to correct; undefined when the call names no product or one that does not exist.
  constructor(
    message: string,
    readonly field?: keyof Product | "repository",
  ) {
    super(message);
  }
}

const repositoryColumns = { name: productRepositories.name, connectedBy: productRepositories.connectedBy, connectedAt: productRepositories.connectedAt };
const productColumns = { name: products.name, prefix: products.prefix };
const checkColumns = { checkPassesOlderVersions: products.checkPassesOlderVersions, checkFailsWithoutRule: products.checkFailsWithoutRule };

export async function listProducts(q: SpaceDb): Promise<ProductWithRepository[]> {
  return q
    .select({ ...productColumns, restricted: products.restricted, withdrawUntil: products.withdrawUntil, repository: repositoryColumns })
    .from(products)
    .leftJoin(productRepositories, eq(productRepositories.productId, products.id))
    .where(q.visible)
    .orderBy(asc(sql`lower(${products.name})`), asc(products.prefix));
}

export async function countRules(db: SpaceDb): Promise<Map<string, number>> {
  const counted = await db.select({ prefix: products.prefix, rules: count() }).from(rules).innerJoin(products, eq(products.id, rules.productId)).where(db.visible).groupBy(products.prefix);
  return new Map(counted.map((p) => [p.prefix, p.rules]));
}

// Two products can have the same name; the prefix tells them apart.
export function productLabel(product: Product, all: Product[]): string {
  return all.some((p) => p.name === product.name && p.prefix !== product.prefix) ? `${product.name} (${product.prefix})` : product.name;
}

// The product a call names by its prefix. With lock, creating Rules in it, changing their sentences and changing its
// prefix run one at a time until the transaction ends.
export async function findProduct(q: SpaceDb, prefix: string | undefined, { lock = false } = {}): Promise<Product & { id: number; restricted: boolean; withdrawUntil: WithdrawalLimit }> {
  if (prefix?.trim()) {
    const query = q.select({ id: products.id, ...productColumns, restricted: products.restricted, withdrawUntil: products.withdrawUntil }).from(products).where(and(eq(products.prefix, prefix.trim().toUpperCase()), q.visible));
    const [found] = await (lock ? query.for("update") : query);
    if (found) return found;
  }
  const known = (await listProducts(q)).map((p) => `${p.name} (${p.prefix})`).join(", ");
  throw new InvalidProduct(
    `${prefix?.trim() ? `No product has the prefix ${prefix.trim()}.` : "Say which product, by its prefix."} ${known ? `The products are: ${known}.` : "This Rulark has no product yet: register one first, with a name and a prefix."}`,
  );
}

export async function registerProduct(db: SpaceDb, { restricted = false, ...input }: Product & { restricted?: boolean }): Promise<Product> {
  const product = { name: validName(input.name), prefix: validPrefix(input.prefix) };
  await transaction(db, async (tx) => {
    await lockProducts(tx);
    await refuseUsedPrefix(tx, product.prefix);
    await savingPrefix(product.prefix, () => tx.insert(products).values({ ...product, restricted }));
  });
  return product;
}

// Fields left out keep their value. The prefix can change only before the first Rule, whose id starts with it.
export async function changeProduct(db: SpaceDb, prefix: string | undefined, change: Partial<Product>): Promise<Product> {
  return transaction(db, async (tx) => {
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
    await savingPrefix(next.prefix, () => tx.update(products).set(next).where(eq(products.id, product.id)));
    return next;
  });
}

export async function restrictProduct(db: SpaceDb, prefix: string | undefined, restricted: boolean): Promise<Product> {
  const { id, name, prefix: own } = await findProduct(db, prefix);
  await db.update(products).set({ restricted }).where(eq(products.id, id));
  return { name, prefix: own };
}

export async function getCheckChoices(db: SpaceDb, prefix: string): Promise<CheckChoices> {
  const { id } = await findProduct(db, prefix);
  const [choices] = await db.select(checkColumns).from(products).where(eq(products.id, id));
  return choices!;
}

export async function chooseChecks(db: SpaceDb, prefix: string | undefined, choices: CheckChoices): Promise<Product> {
  const { id, name, prefix: own } = await findProduct(db, prefix);
  await db.update(products).set(choices).where(eq(products.id, id));
  return { name, prefix: own };
}

export async function limitWithdrawal(db: SpaceDb, prefix: string | undefined, withdrawUntil: WithdrawalLimit): Promise<Product> {
  const { id, name, prefix: own } = await findProduct(db, prefix);
  await db.update(products).set({ withdrawUntil }).where(eq(products.id, id));
  return { name, prefix: own };
}

// Replaces the repository the product had. Its evidence counts once its own workflow names the product too (acceptEvidence).
export async function connectRepository(db: SpaceDb, prefix: string | undefined, { repository, by }: { repository: string; by: string }): Promise<ProductWithRepository> {
  const { id, ...product } = await findProduct(db, prefix);
  const name = validRepository(repository);
  const connection = { name, connectedBy: by, connectedAt: new Date() };
  // Connecting the one it already has keeps its id, and so the marks.
  const githubId = sql`case when lower(${productRepositories.name}) = ${name.toLowerCase()} then ${productRepositories.githubId} end`;
  await savingRepository(() => db.insert(productRepositories).values({ productId: id, ...connection }).onConflictDoUpdate({ target: productRepositories.productId, set: { ...connection, githubId } }));
  return { ...product, repository: connection };
}

// The stored evidence stays, and counts again once the same repository is connected to the product again
// and sends evidence.
export async function disconnectRepository(db: SpaceDb, prefix: string | undefined): Promise<ProductWithRepository> {
  const { id, ...product } = await findProduct(db, prefix);
  await db.delete(productRepositories).where(eq(productRepositories.productId, id));
  return { ...product, repository: null };
}

// The connections to the repository that speaks: by GitHub's id, or by the name until the first evidence stores the id.
export function connectedTo(from: { githubId: number; name: string }) {
  const { githubId, name } = productRepositories;
  return or(eq(githubId, from.githubId), and(isNull(githubId), eq(sql`lower(${name})`, from.name.toLowerCase())));
}

// The product, when the repository that speaks is the one connected to it; undefined otherwise. Stores GitHub's id and the
// current name. Throws InvalidProduct when another space has proven the same repository.
export async function acceptEvidence(db: Db | Tx, prefix: string, from: { githubId: number; name: string }): Promise<(Product & { id: number }) | undefined> {
  const [product] = await savingRepository(() =>
    db
      .update(productRepositories)
      .set(from)
      .from(products)
      .where(
        and(
          eq(products.id, productRepositories.productId),
          eq(products.prefix, prefix.trim().toUpperCase()),
          connectedTo(from),
        ),
      )
      .returning({ id: products.id, ...productColumns }),
  );
  return product;
}

// In one space, registering products and changing them run one at a time, so the checks see each other. Between spaces, the
// database keeps each prefix unique (savingPrefix).
async function lockProducts(tx: Tx): Promise<void> {
  // The first space keeps the key of the server from before spaces, so that no two versions running during a deploy have different ones.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(case current_schema() when 'space_1' then 'products' else 'products of ' || current_schema() end))`);
}

// Whether the person sees the product of a row, for a refusal that would name it.
const seenBy = (tx: SpaceTx) => sql<boolean>`${tx.visible ?? sql`true`}`;

const takenPrefix = (prefix: string) => new InvalidProduct(`The prefix ${prefix} is taken. Choose another one.`, "prefix");

async function refuseUsedPrefix(tx: SpaceTx, prefix: string, except = 0): Promise<void> {
  const former = tx.select({ id: formerPrefixes.productId }).from(formerPrefixes).where(eq(formerPrefixes.prefix, prefix));
  const [holder] = await tx
    .select({ ...productColumns, seen: seenBy(tx) })
    .from(products)
    .where(and(ne(products.id, except), or(eq(products.prefix, prefix), inArray(products.id, former))));
  if (holder && !holder.seen) throw takenPrefix(prefix);
  if (holder) throw new InvalidProduct(`${holder.name} ${holder.prefix === prefix ? "has" : "once had"} the prefix ${prefix}. Choose another one.`, "prefix");
}

// The database refuses a prefix that a product of another space has or had. The message leaves that product out: the person may
// not be in its space.
async function savingPrefix(prefix: string, save: () => PromiseLike<unknown>): Promise<void> {
  await refusedAs("space_prefixes_pkey", takenPrefix(prefix), save);
}

// The database refuses a repository that another space has proven, by its name or by GitHub's id.
function savingRepository<T>(save: () => PromiseLike<T>): Promise<T> {
  return refusedAs("space_repositories_one_space", new InvalidProduct("This repository is connected in another space. It has to be disconnected there first.", "repository"), save);
}

async function refusedAs<T>(constraint: string, refusal: InvalidProduct, save: () => PromiseLike<T>): Promise<T> {
  try {
    return await save();
  } catch (error) {
    const cause = error instanceof DrizzleQueryError ? (error.cause as { constraint?: string } | undefined) : undefined;
    if (cause?.constraint === constraint) throw refusal;
    throw error;
  }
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

function validRepository(value: string): string {
  const name = /^(?:https:\/\/github\.com\/)?([\w-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(value.trim())?.[1];
  if (!name) throw new InvalidProduct("Write the repository as owner/name, such as acme/shop.", "repository");
  return name;
}
