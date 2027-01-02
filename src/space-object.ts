// The Durable Object of one space (ADR 0010). Its SQLite database has everything of the space, and D1 what the spaces share. It
// answers the requests of src/core/reach.ts, which src/d1-spaces.ts sends.
import { DurableObject } from "cloudflare:workers";
import type { D1Database } from "@cloudflare/workers-types";
import { and, eq, gt, inArray, lte, type SQL, sql } from "drizzle-orm";
import type { BatchItem } from "drizzle-orm/batch";
import { drizzle as drizzleD1 } from "drizzle-orm/d1";
import { drizzle } from "drizzle-orm/durable-sqlite";
import type { InstanceRead } from "./app";
import type { Access } from "./core/access";
import { type Standing, standingOf } from "./core/account-deletion";
import type { InstanceData } from "./core/account";
import { consentsTo } from "./core/agents";
import { SpaceFrozen } from "./core/frozen";
import type { MemberLimit } from "./core/limits";
import { type Entered, type MemberRequest, memberRequests, type Person, type SpaceRow, type Visited, type VisitRequest, visitRequests } from "./core/reach";
import { asRefusal, type Refusal } from "./core/refusals";
import { type Role, roles } from "./core/roles";
import { loadAll, type Origin } from "./core/rules";
import { type Encryption, textsOf, viewOf } from "./core/texts";
import type { Db, Tx } from "./db/client";
import { holdSpace } from "./db/held-space";
import * as shared from "./db/shared-sqlite-schema";
import { rowOf, spacesWhere } from "./d1-directory";
import type { FirstAsk } from "./web/first-ask";
import { joinDirectory, leaveDirectory, loginOf } from "./db/sqlite-members";
import { openSpaceDatabase } from "./db/space-sqlite";
import { productMembers, productRepositories, products, productRoles, spaceInvites, spaceMembers, spaceRoles } from "./db/space-sqlite-schema";
import { withoutParameters } from "./log";

export interface SpaceEnv {
  DB: D1Database;
  SPACE: { getByName(space: string, options?: { locationHint: "enam" }): Pick<SpaceObject, "openPage" | "openAgent" | "enter" | "visit" | "create" | "erase" | "standing" | "forget" | "dropRepository" | "waitingFor"> };
}

export interface SpaceSettings {
  encryption?: Encryption;
  memberLimit?: MemberLimit;
  instance?: InstanceData;
}

// One version that waits for the approval of a person.
export interface Waiting {
  userId: string;
  product: string;
  area: string;
  since: Date;
}

// absent: the person is not in the space, whatever the directory said.
export type Outcome = { answer: unknown } | { refusal: Refusal } | { absent: true };

// What a page starts from: who the session is of, their spaces, and the answer to what it asks first.
export interface OpenedPage {
  signedIn?: { session: typeof shared.sessions.$inferSelect; user: typeof shared.users.$inferSelect };
  // What the instance keeps about them, when this Rulark is an instance that keeps something.
  instance?: InstanceRead;
  // In the order of spacesWhere. Undefined when the directory listed a space that the person is not in, which it no longer does.
  spaces?: (SpaceRow & { byPrefix: boolean })[];
  // Of the first of those spaces.
  outcome?: Exclude<Outcome, { absent: true }>;
}

// What an agent's request starts from: what checks its token, who it speaks for, and the spaces it reaches, oldest first.
export interface OpenedAgent {
  keys: (typeof shared.jwks.$inferSelect)[];
  user?: typeof shared.users.$inferSelect;
  consents: { since: Date | null }[];
  spaces: SpaceRow[];
  prefixes: { prefix: string; space: number }[];
  instance?: InstanceRead;
}

export abstract class SpaceObject extends DurableObject<SpaceEnv> {
  protected abstract settings(): SpaceSettings;

  #opened: Promise<unknown> | undefined;
  // Undefined until this object changes it: a request read it in D1 just before. Besides this object, only the operator changes it,
  // to erase the space at once (eraseNow).
  #deletesAt: Date | null | undefined;
  // Set while D1 could not say what a change left there: then nothing changes the space.
  #unsure = false;

  // The object is named by the id of its space.
  get #id(): number {
    return Number(this.ctx.id.name);
  }

  // One request of a person in the space, who may have left it since the directory was read.
  async enter(space: SpaceRow, person: Person, via: Origin, name: MemberRequest, args: unknown[]): Promise<Outcome> {
    return this.#answer(name, async () => {
      const { own, visited } = await this.#open(space.deletesAt);
      if (person.userId === null) throw new Error("Only who signed in reaches a space.");
      const access = await accessOf(own, person.userId);
      if (!access) {
        await leaveDirectory(visited.db, this.#id, person.userId);
        return { absent: true };
      }
      const at: Entered = { ...visited, ...space, deletesAt: this.#frozen(space.deletesAt), person, via, access, texts: () => textsOf(visited.db, this.#id, space.textKey, visited.encryption) };
      return { answer: await (memberRequests[name] as (at: Entered, ...rest: unknown[]) => Promise<unknown>)(at, ...args) };
    });
  }

  // Reads in D1 what a page starts from, and asks the space it leads to, which may be another one: from here both are near, and
  // from the Worker each would be a trip across the ocean (ADR 0010).
  async openPage(token: string, { preferred, act }: FirstAsk): Promise<OpenedPage> {
    const d1 = drizzleD1(this.env.DB);
    const whose = (session: SQL | undefined) => d1.select({ id: shared.sessions.userId }).from(shared.sessions).where(session);
    const byToken = eq(shared.sessions.token, token);
    // A batch gives each row by the names of its columns, so none of these may select two columns of the same name.
    const [[session], [user], found] = await d1.batch([
      d1.select().from(shared.sessions).where(byToken),
      d1.select().from(shared.users).where(inArray(shared.users.id, whose(byToken))),
      spacesWhere(d1, inArray(shared.spaceMembers.userId, whose(and(byToken, gt(shared.sessions.expiresAt, new Date())))), act?.prefix, preferred),
    ]);
    const signedIn = session && user && { session, user };
    const spaces = found.map((space) => ({ ...rowOf(space), byPrefix: space.prefix !== null }));
    const [first] = spaces;
    const kept = signedIn?.user.githubId ? this.#instanceOf(signedIn.user.githubId) : undefined;
    if (!signedIn || !act?.call || !first || first.blocked || signedIn.user.blockedAt) return { signedIn, instance: await kept, spaces };
    const { byPrefix, ...space } = first;
    const at = space.id === this.#id ? this : this.env.SPACE.getByName(String(space.id), { locationHint: "enam" });
    // A fault is left out: the page then asks the space itself, and reports it as its own rather than as one of the sign-in.
    const answering: Promise<Outcome | undefined> = at.enter(space, { login: signedIn.user.githubLogin!, userId: signedIn.user.id }, "web", "act", [byPrefix ? act.prefix : undefined, act.call]).catch(() => undefined);
    const [instance, outcome] = await Promise.all([kept, answering]);
    return outcome && "absent" in outcome ? { signedIn, instance } : { signedIn, instance, spaces, outcome };
  }

  // The same for an agent's request. Its token is not verified yet, so this only says what to read.
  async openAgent(userId: string, clientId: string): Promise<OpenedAgent> {
    const d1 = drizzleD1(this.env.DB);
    const reached = and(
      eq(shared.spaceMembers.userId, userId),
      inArray(shared.spaceMembers.spaceId, d1.select({ id: shared.agentSpaces.spaceId }).from(shared.agentSpaces).where(and(eq(shared.agentSpaces.userId, userId), eq(shared.agentSpaces.clientId, clientId)))),
    );
    const [keys, [user], consents, spaces, prefixes] = await d1.batch([
      d1.select().from(shared.jwks),
      d1.select().from(shared.users).where(eq(shared.users.id, userId)),
      consentsTo(d1 as unknown as Db, userId, clientId) as unknown as BatchItem<"sqlite"> & PromiseLike<{ since: Date | null }[]>,
      spacesWhere(d1, reached, undefined),
      d1.select({ prefix: shared.spacePrefixes.prefix, space: shared.spaceMembers.spaceId }).from(shared.spacePrefixes).innerJoin(shared.spaceMembers, eq(shared.spaceMembers.spaceId, shared.spacePrefixes.spaceId)).where(reached),
    ]);
    return { keys, user, consents: consents as { since: Date | null }[], spaces: spaces.map(rowOf), prefixes, instance: user?.githubId ? await this.#instanceOf(user.githubId) : undefined };
  }

  async #instanceOf(githubId: string): Promise<InstanceRead | undefined> {
    const { instance } = this.settings();
    const db = drizzleD1(this.env.DB) as unknown as Db;
    if (!instance) return undefined;
    try {
      const [admitted, address] = await Promise.all([instance.admits(db, githubId), instance.address(db, githubId)]);
      return { admitted, address };
    } catch (error) {
      throw withoutParameters(error);
    }
  }

  // What waits for each of these people who can approve Rules here, by product and Area (RULARK-332, 333).
  async waitingFor(textKey: string | null, userIds: string[]): Promise<Waiting[]> {
    const { own, visited } = await this.#open(null);
    const tx = viewOf(own as unknown as Db, { texts: await textsOf(visited.db, this.#id, textKey, visited.encryption), visible: undefined });
    const records = await loadAll(tx);
    const byPrefix = new Map((await own.select({ id: products.id, prefix: products.prefix, restricted: products.restricted }).from(products)).map((p) => [p.prefix, p]));
    const found: Waiting[] = [];
    for (const userId of userIds) {
      const access = await accessOf(own, userId);
      if (!access) continue;
      for (const { rule } of records) {
        const { id, restricted } = byPrefix.get(rule.product.prefix)!;
        const onProduct = access.products.get(id);
        const sees = access.roles.has("administers") || onProduct !== undefined || (access.whole && !restricted);
        const approves = access.roles.has("approves") || onProduct?.has("approves");
        // A Rule marked for refinement cannot be approved, and one set aside does not wait.
        if (!sees || !approves || !rule.pending || rule.place !== "active" || rule.refinement) continue;
        const since = rule.pending.approvalWithdrawals.at(-1)?.withdrawnAt ?? rule.pending.createdAt;
        found.push({ userId, product: rule.product.name, area: rule.area, since });
      }
    }
    return found;
  }

  async visit(deletesAt: Date | null, name: VisitRequest, args: unknown[]): Promise<Outcome> {
    return this.#answer(name, async () => {
      const { visited } = await this.#open(deletesAt);
      return { answer: await (visitRequests[name] as (at: Visited, ...rest: unknown[]) => Promise<unknown>)(visited, ...args) };
    });
  }

  // Puts the first member in, with every role. The directory comes last, so nobody finds a space that has no member yet.
  async create(userId: string): Promise<void> {
    const { own, visited } = await this.#open(null);
    const [who] = await drizzleD1(this.env.DB).select({ login: loginOf }).from(shared.users).where(eq(shared.users.id, userId));
    await visited.inSpace(async () => {
      await own.insert(spaceMembers).values({ userId });
      await own.insert(spaceRoles).values(roles.map((role) => ({ userId, role, givenBy: who!.login })));
    });
    await joinDirectory(visited.db, this.#id, userId);
  }

  // Erases everything of the space, once its deletion is due. The storage goes first: a failure leaves the space due in D1, and
  // the next run erases it again. The prefixes of its products stay reserved (RULARK-058).
  async erase(): Promise<void> {
    const due = and(eq(shared.spaces.id, this.#id), lte(shared.spaces.deletesAt, new Date()));
    const d1 = drizzleD1(this.env.DB);
    await this.#alone(async () => {
      const [found] = await d1.select({ id: shared.spaces.id }).from(shared.spaces).where(due);
      if (!found) throw new Error(`The deletion of space ${this.#id} is not due.`);
      await this.ctx.storage.deleteAll();
      this.#opened = undefined;
      await d1.delete(shared.spaces).where(due);
    });
  }

  async standing(userId: string): Promise<Standing> {
    const { own } = await this.#open(null);
    const members = await own.select({ userId: spaceMembers.userId }).from(spaceMembers);
    const administrators = await own.select({ userId: spaceRoles.userId }).from(spaceRoles).where(eq(spaceRoles.role, "administers"));
    return standingOf(userId, members.map((m) => m.userId), administrators.map((a) => a.userId));
  }

  // Erases what the space keeps about a person who deletes their account, in or out of the space: their membership, the invites
  // they made, and their addresses. Says whether it did: it keeps its only administrator. It holds in a frozen space too.
  async forget(userId: string, addresses: string[]): Promise<boolean> {
    const { own, visited, evenFrozen } = await this.#open(null);
    const forgotten = evenFrozen(async () => {
      const standing = await this.standing(userId);
      if (standing === "alone" || standing === "shared") return false;
      // Before the membership, as when a member leaves: an agent authorized earlier gets no space back (RULARK-029).
      if (standing === "free") await drizzleD1(this.env.DB).delete(shared.agentSpaces).where(and(eq(shared.agentSpaces.spaceId, this.#id), eq(shared.agentSpaces.userId, userId)));
      await own.delete(spaceInvites).where(eq(spaceInvites.invitedBy, userId));
      await own
        .update(spaceInvites)
        .set({ closedAt: sql`coalesce(${spaceInvites.closedAt}, ${Date.now()})`, email: null })
        .where(inArray(sql`lower(${spaceInvites.email})`, addresses.map((a) => a.toLowerCase())));
      await own.delete(spaceMembers).where(eq(spaceMembers.userId, userId));
      return true;
    });
    const left = async () => {
      const gone = await forgotten;
      if (gone) await leaveDirectory(visited.db, this.#id, userId);
      return gone;
    };
    return left().catch((error: unknown) => {
      throw withoutParameters(error);
    });
  }

  // Another space proved that the repository is its own (RULARK-143). This holds in a frozen space too: no member asked for it.
  async dropRepository(product: number, name: string): Promise<void> {
    const { own } = await this.#open(null);
    await own.delete(productRepositories).where(and(eq(productRepositories.productId, product), eq(sql`lower(${productRepositories.name})`, name)));
  }

  async #answer(name: string, run: () => Promise<Outcome>): Promise<Outcome> {
    const outcome = () =>
      run().catch((error: unknown) => {
        const refusal = asRefusal(error);
        if (refusal) return { refusal };
        throw withoutParameters(error);
      });
    if (name !== "confirmDeletion" && name !== "cancelDeletion") return outcome();
    // Nothing else runs until this object knows whether the space takes changes.
    return this.#alone(async () => {
      this.#unsure = true;
      try {
        return await outcome();
      } finally {
        await this.#readDeletion();
      }
    });
  }

  async #readDeletion(): Promise<void> {
    const [space] = await drizzleD1(this.env.DB).select({ deletesAt: shared.spaces.deletesAt }).from(shared.spaces).where(eq(shared.spaces.id, this.#id));
    if (space) this.#deletesAt = space.deletesAt;
    this.#unsure = false;
  }

  // Runs with no other request in between. A throw inside the block would end the object, so a failure waits for its end.
  async #alone<T>(work: () => Promise<T>): Promise<T> {
    const done = await this.ctx.blockConcurrencyWhile(() =>
      work().then(
        (result) => ({ result }),
        (failure: unknown) => ({ failure: withoutParameters(failure) }),
      ),
    );
    if ("failure" in done) throw done.failure;
    return done.result;
  }

  #frozen(read: Date | null): Date | null {
    return this.#deletesAt === undefined ? read : this.#deletesAt;
  }

  // Connections of this request alone: the core keeps on them what the person sees.
  async #open(deletesAt: Date | null) {
    this.#opened ??= openSpaceDatabase(this.ctx.storage).catch((failure: unknown) => {
      this.#opened = undefined;
      throw failure;
    });
    await this.#opened;
    if (this.#unsure) await this.#readDeletion();
    const { storage } = this.ctx;
    const own = drizzle(this.ctx.storage);
    const db = drizzleD1(this.env.DB) as unknown as Db;
    const steps: (() => Promise<void>)[] = [];
    let running = false;
    let changesBefore = 0;
    const changes = () => Number(storage.sql.exec("select total_changes() as n").one().n);
    const refuseChanges = () => {
      if (!running || changes() === changesBefore) return;
      if (this.#unsure) throw new Error("Whether the space takes changes is not known.");
      const frozen = this.#frozen(deletesAt);
      if (frozen) throw new SpaceFrozen(frozen);
    };
    // A transaction inside another is part of it: the core lets every failure undo the whole request. While the deletion of the
    // space is scheduled, one that changed something is undone, so no action can forget to refuse (RULARK-055).
    const transaction = async <T>(work: (tx: Tx) => Promise<T>, check = refuseChanges): Promise<T> => {
      const tx = own as unknown as Tx;
      if (running) return work(tx);
      // eslint-disable-next-line no-restricted-syntax -- what atomically runs on
      return storage.transaction(async () => {
        running = true;
        changesBefore = changes();
        try {
          return await work(tx).finally(check);
        } finally {
          running = false;
        }
      });
    };
    Object.assign(own, { transaction: (work: (tx: Tx) => Promise<unknown>) => transaction(work) });
    const inSpace: Visited["inSpace"] = async (work) => {
      const result = await transaction(work);
      for (const step of steps.splice(0)) await step();
      return result;
    };
    const dropRepository = (space: number, product: number, name: string) => this.env.SPACE.getByName(String(space)).dropRepository(product, name);
    holdSpace({ space: this.#id, own: own as unknown as Db, shared: db, refuseChanges, after: (step) => steps.push(step), dropRepository });
    return { own, evenFrozen: <T>(work: () => Promise<T>) => transaction(work, () => {}), visited: { ...this.settings(), db, inSpace, erase: () => this.erase() } };
  }
}

async function accessOf(own: ReturnType<typeof drizzle>, userId: string): Promise<Access | undefined> {
  const [member] = await own.select({ whole: spaceMembers.whole }).from(spaceMembers).where(eq(spaceMembers.userId, userId));
  if (!member) return undefined;
  const onSpace = await own.select({ role: spaceRoles.role }).from(spaceRoles).where(eq(spaceRoles.userId, userId));
  const included = await own
    .select({ productId: productMembers.productId, role: productRoles.role })
    .from(productMembers)
    .leftJoin(productRoles, and(eq(productRoles.userId, productMembers.userId), eq(productRoles.productId, productMembers.productId)))
    .where(eq(productMembers.userId, userId));
  const products = new Map([...Map.groupBy(included, (r) => r.productId)].map(([id, rows]) => [id, new Set(rows.flatMap((r) => (r.role ? [r.role as Role] : [])))]));
  return { whole: member.whole, roles: new Set(onSpace.map((r) => r.role as Role)), products };
}
