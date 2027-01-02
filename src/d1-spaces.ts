// The spaces of a Rulark on Cloudflare: D1 says where each one is, and its Durable Object answers (src/space-object.ts).
import { and, asc, eq, inArray, lte, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { LimitPerson } from "./admission";
import type { InstanceRead, Store } from "./app";
import { d1Accounts } from "./d1-accounts";
import { authDatabase } from "./auth";
import { allowedBefore, consentsTo, reachedSpaces } from "./core/agents";
import { NoSpace, SpaceBlocked } from "./core/no-space";
import { NO_LONGER_VALID as DELETION_LINK_GONE } from "./core/deletion";
import { InvalidInvite, NO_LONGER_VALID } from "./core/invites";
import { InvalidMember } from "./core/members";
import { NotInSpace, type Person, type Reach, reachThrough, type SaveEvidence, type SpaceRow, type Wanted } from "./core/reach";
import { errorOf } from "./core/refusals";
import type { Origin } from "./core/rules";
import { hashOf } from "./core/tokens";
import type { Db } from "./db/client";
import * as shared from "./db/shared-sqlite-schema";
import { among } from "./db/sqlite-store";
import { limitByPerson } from "./entry/person-limit";
import { describeError } from "./log";
import { rowColumns, rowOf, spacesWhere } from "./d1-directory";
import { isPersonBlocked } from "./core/blocks";
import { preferenceStore, readPreferences } from "./core/preferences";
import type { OpenedAgent, OpenedPage, Outcome, SpaceEnv } from "./space-object";
import type { Ahead, FirstAsk } from "./web/first-ask";

const { inviteTokens, spaceMembers: directory, spacePrefixes, spaces } = shared;

// Every space is in the eastern United States, next to D1. Only the first call to an object counts.
const objectOf = ({ SPACE }: SpaceEnv, space: number) => SPACE.getByName(String(space), { locationHint: "enam" });

const answerOf = (outcome: Exclude<Outcome, { absent: true }>): never => {
  if ("refusal" in outcome) throw errorOf(outcome.refusal);
  return outcome.answer as never;
};

// What a request starts from, read in one call to an object next to D1. forget: what the request changes may be in it.
interface ReadAhead {
  user(userId: string): Promise<UserRow | undefined>;
  instance(githubId: string): Promise<InstanceRead | undefined>;
  // The space that a request of this person wants, when it was read.
  space(userId: string | null, wanted: Wanted): Promise<{ space: SpaceRow; byPrefix: boolean } | undefined>;
  forget(): void;
}

type UserRow = typeof shared.users.$inferSelect;

// For a page or a form, once it asks whose its session is.
class Page implements ReadAhead {
  #opened: Promise<OpenedPage> | undefined;

  constructor(
    private env: SpaceEnv,
    readonly ask: FirstAsk,
  ) {}

  open(token: string): Promise<OpenedPage> {
    // Any object can read D1. The one of the space that the page probably shows saves a call between two of them.
    return (this.#opened ??= this.env.SPACE.getByName(String(this.ask.preferred || "door"), { locationHint: "enam" }).openPage(token, this.ask));
  }

  async of(userId: string | null): Promise<OpenedPage | undefined> {
    const opened = await this.#opened;
    return opened?.signedIn?.user.id === userId ? opened : undefined;
  }

  user = async (userId: string) => (await this.of(userId))?.signedIn?.user;

  async instance(githubId: string): Promise<InstanceRead | undefined> {
    const opened = await this.#opened;
    return opened?.signedIn?.user.githubId === githubId ? opened.instance : undefined;
  }

  async space(userId: string | null, { id, prefix }: Wanted) {
    const spaces = (await this.of(userId))?.spaces;
    const read = id !== undefined ? spaces?.find((s) => s.id === id) : prefix === this.ask.act?.prefix ? spaces?.[0] : undefined;
    return read && { space: read, byPrefix: read.byPrefix };
  }

  forget(): void {
    this.#opened = undefined;
  }
}

// For an agent's request, once it asks for the keys that verify its token.
class Agent implements ReadAhead {
  #opened: Promise<OpenedAgent> | undefined;

  constructor(
    private env: SpaceEnv,
    private asked: { userId: string; clientId: string },
  ) {}

  async keys(): Promise<OpenedAgent["keys"]> {
    this.#opened ??= this.env.SPACE.getByName("door", { locationHint: "enam" }).openAgent(this.asked.userId, this.asked.clientId);
    return (await this.#opened).keys;
  }

  // The token may turn out to be of someone else.
  async of(userId: string | null, clientId = this.asked.clientId): Promise<OpenedAgent | undefined> {
    return this.asked.userId === userId && this.asked.clientId === clientId ? this.#opened : undefined;
  }

  user = async (userId: string) => (await this.of(userId))?.user;

  async instance(githubId: string): Promise<InstanceRead | undefined> {
    const opened = await this.#opened;
    return opened?.user?.githubId === githubId ? opened.instance : undefined;
  }

  async space(userId: string | null, { id, prefix }: Wanted) {
    const opened = await this.of(userId);
    const holder = opened?.prefixes.find((p) => p.prefix === prefix?.trim().toUpperCase())?.space;
    const space = opened?.spaces.find((s) => s.id === (id ?? holder)) ?? (id === undefined ? opened?.spaces[0] : undefined);
    return space && { space, byPrefix: space.id === holder };
  }

  forget(): void {
    this.#opened = undefined;
  }
}

// preferred: the space the person chose last, which may not be theirs anymore. only: for an agent, the only spaces it reaches,
// among those of the person. ahead: what was read for this request. changes: whether the request can change something.
export function d1ReachesOf(env: SpaceEnv, person: Person, { preferred, only }: { preferred?: number; only?: readonly number[] } = {}, ahead?: ReadAhead, changes = false): (via: Origin) => Reach {
  const db = drizzle(env.DB);
  const mine = and(eq(directory.userId, person.userId ?? ""), only && among(directory.spaceId, only));

  // Until a space turns out not to have the person anymore.
  let start = ahead;
  // An agent reaches less than its person, so each of the two uses only what was read for it.
  const page = ahead instanceof Page ? ahead : undefined;
  if (only ? page : !page) start = undefined;
  // What was read holds until the request reaches a space, where it may change what it read.
  const reached = <T>(answering: Promise<T>): Promise<T> => answering.finally(() => changes && ahead?.forget());

  async function locate({ id, prefix }: Wanted): Promise<{ space: SpaceRow; byPrefix: boolean } | undefined> {
    const read = await start?.space(person.userId, { id, prefix });
    if (read && (!only || only.includes(read.space.id))) return read;
    const [found] = await spacesWhere(db, and(mine, id === undefined ? undefined : eq(directory.spaceId, id)), prefix, preferred).limit(1);
    if (!found) return undefined;
    return { space: rowOf(found), byPrefix: found.prefix !== null };
  }

  return reachThrough(
    {
      enter: (async (wanted, via, name, args) => {
        for (;;) {
          const found = await locate(wanted);
          if (!found && wanted.id !== undefined) throw new NotInSpace();
          if (!found) throw new NoSpace();
          if (found.space.blocked) throw new SpaceBlocked(found.space.name);
          const asked = args(found.byPrefix);
          const first = start && page?.ask.act;
          if (first?.call && wanted.id === undefined && wanted.prefix === first.prefix && name === "act" && JSON.stringify(asked[1]) === JSON.stringify(first.call)) {
            const outcome = (await page?.of(person.userId))?.outcome;
            if (outcome) return answerOf(outcome);
          }
          const outcome: Outcome = await reached(objectOf(env, found.space.id).enter(found.space, person, via, name, asked));
          // The directory no longer lists that space, so the next turn finds another one.
          if (!("absent" in outcome)) return answerOf(outcome);
          start = undefined;
        }
      }) as Parameters<typeof reachThrough>[0]["enter"],
      visit: (async (through, name, ...args) => {
        const led: SQL = "id" in through ? eq(spaces.id, through.id) : inArray(spaces.id, db.select({ id: inviteTokens.spaceId }).from(inviteTokens).where(eq(inviteTokens.tokenHash, await hashOf(through.invite))));
        const [space] = await db.select(rowColumns).from(spaces).where(led);
        if (!space) throw "id" in through ? new InvalidMember(DELETION_LINK_GONE) : new InvalidInvite(NO_LONGER_VALID);
        return answerOf((await reached(objectOf(env, space.id).visit(space.deletesAt, name, args))) as never);
      }) as Parameters<typeof reachThrough>[0]["visit"],
      shared: (work) => work(db as unknown as Db),
      list: async () => {
        const read = start && (await page?.of(person.userId))?.spaces;
        if (read) return read.map(({ id, name }) => ({ id, name })).sort((a, b) => a.id - b.id);
        return db.select({ id: spaces.id, name: spaces.name }).from(directory).innerJoin(spaces, eq(spaces.id, directory.spaceId)).where(mine).orderBy(asc(spaces.id));
      },
      // A failure halfway, or the deletion of the account meanwhile, leaves a space that nobody finds.
      create: async (name, userId) => {
        const [space] = await db.insert(spaces).values({ name }).returning({ id: spaces.id });
        await reached(objectOf(env, space!.id).create(userId));
        return space!.id;
      },
    },
    person,
  );
}

export const saveEvidenceInD1 =
  (env: SpaceEnv): SaveEvidence =>
  async (prefix, source, report) => {
    const [found] = await drizzle(env.DB).select(rowColumns).from(spacePrefixes).innerJoin(spaces, eq(spaces.id, spacePrefixes.spaceId)).where(eq(spacePrefixes.prefix, prefix.trim().toUpperCase()));
    if (!found) return undefined;
    return answerOf((await objectOf(env, found.id).visit(found.deletesAt, "saveEvidence", [{ name: found.name, blocked: found.blockedAt !== null }, prefix, source, report])) as never);
  };

// asked: what this request reads ahead. Without it, and for what it does not say, each read is a query of its own.
export function d1Store(env: SpaceEnv, asked?: Ahead, changes = false): { db: Db; store: Store; limitPerson: LimitPerson } {
  const d1 = drizzle(env.DB, { schema: shared });
  const db = d1 as unknown as Db;
  const agent = asked && "agent" in asked ? new Agent(env, asked.agent) : undefined;
  const page = asked && !("agent" in asked) ? new Page(env, asked) : undefined;
  const ahead = agent ?? page;
  const auth = authDatabase(d1, "sqlite", shared);
  const preferences = preferenceStore(db);
  return {
    db,
    limitPerson: async (userId, caller) => (await page?.of(userId))?.wait ?? limitByPerson(env.PERSON_LIMIT)(userId, caller),
    store: {
      auth: page ? (options) => withSession(auth(options), page) : agent ? (options) => withAgent(auth(options), agent) : auth,
      reachesOf: (person, among) => d1ReachesOf(env, person, among, ahead, changes),
      saveEvidence: saveEvidenceInD1(env),
      accounts: d1Accounts(env, (space) => objectOf(env, space)),
      isBlocked: async (userId) => {
        const user = await ahead?.user(userId);
        return user ? user.blockedAt !== null : isPersonBlocked(db, userId);
      },
      agentAllowed: async (userId, clientId, issuedAt) => allowedBefore(issuedAt, (await agent?.of(userId, clientId))?.consents ?? (await consentsTo(db, userId, clientId))),
      reachedSpaces: async (userId, clientId) => (await agent?.of(userId, clientId))?.spaces.map(({ id }) => id) ?? reachedSpaces(db, userId, clientId),
      instanceRead: async (githubId) => ahead?.instance(githubId),
      preferences: {
        read: async (userId) => {
          const user = await ahead?.user(userId);
          return user ? readPreferences(user) : preferences.read(userId);
        },
        save: async (userId, chosen) => {
          await preferences.save(userId, chosen);
          ahead?.forget();
        },
      },
    },
  };
}

type Adapter = ReturnType<ReturnType<typeof authDatabase>>;

// Better Auth keeps deciding whether a session holds and when it is renewed: only where it reads the session changes.
function withSession(adapter: Adapter, page: Page): Adapter {
  return {
    ...adapter,
    findOne: async <T>(query: Parameters<Adapter["findOne"]>[0]): Promise<T | null> => {
      const [by] = query.where;
      if (query.model !== "session" || query.where.length !== 1 || by?.field !== "token" || !query.join?.user) return adapter.findOne<T>(query);
      const { signedIn } = await page.open(String(by.value));
      return signedIn ? ({ ...signedIn.session, user: signedIn.user } as T) : null;
    },
  };
}

// And it keeps verifying the token of an agent: only where it reads its keys and the person changes.
function withAgent(adapter: Adapter, agent: Agent): Adapter {
  return {
    ...adapter,
    findMany: async <T>(query: Parameters<Adapter["findMany"]>[0]): Promise<T[]> => {
      const keys = query.model === "jwks" && !query.where?.length ? await agent.keys() : [];
      // Without a key, Better Auth makes one and reads it again.
      return keys.length > 0 ? (keys as T[]) : adapter.findMany<T>(query);
    },
    findOne: async <T>(query: Parameters<Adapter["findOne"]>[0]): Promise<T | null> => {
      const [by] = query.where;
      const user = query.model === "user" && query.where.length === 1 && by?.field === "id" && !query.join ? await agent.user(String(by.value)) : undefined;
      return user ? (user as T) : adapter.findOne<T>(query);
    },
  };
}

// The operator's way to delete a space, blocked or not. The name has to match, so a wrong id erases nothing. Says whether it did; after
// a failure the space stays due, and the same call finishes it.
export async function eraseNow(env: SpaceEnv, id: number, name: string): Promise<boolean> {
  const due = await drizzle(env.DB).update(spaces).set({ deletesAt: new Date() }).where(and(eq(spaces.id, id), eq(spaces.name, name))).returning({ id: spaces.id });
  if (due.length === 0) return false;
  await eraseInItsObject(env)(id);
  return true;
}

// What the daily run asks of each space (eraseDueSpaces and eraseExpiredRecords).
export const eraseInItsObject =
  (env: SpaceEnv) =>
  async (space: number): Promise<void> =>
    objectOf(env, space).erase();

const DAY = 86_400_000;

export const eraseAddressesInObjects =
  (env: SpaceEnv) =>
  async (madeBy: Date): Promise<void> => {
    const db = drizzle(env.DB);
    const asked = await db.selectDistinct({ id: inviteTokens.spaceId }).from(inviteTokens).where(lte(inviteTokens.madeAt, madeBy));
    const failures: { space: number; error: unknown }[] = [];
    for (const { id } of asked) {
      try {
        answerOf((await objectOf(env, id).visit(null, "eraseInvites", [madeBy])) as never);
        // An invite is stored a moment after its token, so the last ones are asked for again tomorrow.
        await db.delete(inviteTokens).where(and(eq(inviteTokens.spaceId, id), lte(inviteTokens.madeAt, new Date(madeBy.getTime() - DAY))));
      } catch (error) {
        failures.push({ space: id, error });
      }
    }
    if (failures.length > 0) throw new Error(`The addresses of old invites stay in: ${failures.map(({ space, error }) => `space ${space} (${describeError(error).message})`).join(", ")}`);
  };
