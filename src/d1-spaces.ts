// The spaces of a Rulark on Cloudflare: D1 says where each one is, and its Durable Object answers (src/space-object.ts).
import { and, asc, eq, inArray, lte, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import type { Store } from "./app";
import { d1Accounts } from "./d1-accounts";
import { authDatabase } from "./auth";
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
import { describeError } from "./log";
import { rowColumns, rowOf, spacesWhere } from "./d1-directory";
import { isPersonBlocked } from "./core/blocks";
import { preferenceStore, readPreferences } from "./core/preferences";
import type { OpenedPage, Outcome, SpaceEnv } from "./space-object";
import type { FirstAsk } from "./web/first-ask";

const { inviteTokens, spaceMembers: directory, spacePrefixes, spaces } = shared;

export const FIRST_SPACE = 1;

// Every space is in the eastern United States, next to D1. Only the first call to an object counts.
const objectOf = ({ SPACE }: SpaceEnv, space: number) => SPACE.getByName(String(space), { locationHint: "enam" });

const answerOf = (outcome: Exclude<Outcome, { absent: true }>): never => {
  if ("refusal" in outcome) throw errorOf(outcome.refusal);
  return outcome.answer as never;
};

// What the page being answered starts from, read in one call to an object next to D1, once the page asks whose its session is.
class Page {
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
}

// preferred: the space the person chose last, which may not be theirs anymore. only: for an agent, the only spaces it reaches,
// among those of the person. page: what was read for the page that this person opens.
export function d1ReachesOf(env: SpaceEnv, person: Person, { preferred, only }: { preferred?: number; only?: readonly number[] } = {}, page?: Page): (via: Origin) => Reach {
  const db = drizzle(env.DB);
  const mine = and(eq(directory.userId, person.userId ?? ""), only && among(directory.spaceId, only));

  // Until a space turns out not to have the person anymore.
  let start = page;

  async function locate({ id, prefix }: Wanted): Promise<{ space: SpaceRow; byPrefix: boolean } | undefined> {
    if (person.userId === null) {
      if (id !== undefined && id !== FIRST_SPACE) return undefined;
      const [first] = await db.select(rowColumns).from(spaces).where(eq(spaces.id, FIRST_SPACE));
      return { space: { ...rowOf(first!), blocked: false }, byPrefix: false };
    }
    const opened = only ? undefined : await start?.of(person.userId);
    const read = id !== undefined ? opened?.spaces?.find((s) => s.id === id) : prefix === start?.ask.act?.prefix ? opened?.spaces?.[0] : undefined;
    if (read) return { space: read, byPrefix: read.byPrefix };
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
          const first = start?.ask.act;
          if (first && wanted.id === undefined && wanted.prefix === first.prefix && name === "act" && JSON.stringify(asked[1]) === JSON.stringify(first.call)) {
            const outcome = (await start?.of(person.userId))?.outcome;
            if (outcome) return answerOf(outcome);
          }
          const outcome: Outcome = await objectOf(env, found.space.id).enter(found.space, person, via, name, asked);
          // The directory no longer lists that space, so the next turn finds another one.
          if (!("absent" in outcome)) return answerOf(outcome);
          start = undefined;
        }
      }) as Parameters<typeof reachThrough>[0]["enter"],
      visit: (async (through, name, ...args) => {
        const led: SQL = "id" in through ? eq(spaces.id, through.id) : inArray(spaces.id, db.select({ id: inviteTokens.spaceId }).from(inviteTokens).where(eq(inviteTokens.tokenHash, await hashOf(through.invite))));
        const [space] = await db.select(rowColumns).from(spaces).where(led);
        if (!space) throw "id" in through ? new InvalidMember(DELETION_LINK_GONE) : new InvalidInvite(NO_LONGER_VALID);
        return answerOf((await objectOf(env, space.id).visit(space.deletesAt, name, args)) as never);
      }) as Parameters<typeof reachThrough>[0]["visit"],
      shared: (work) => work(db as unknown as Db),
      list: async () => {
        if (person.userId === null) return [];
        const read = only ? undefined : (await start?.of(person.userId))?.spaces;
        if (read) return read.map(({ id, name }) => ({ id, name })).sort((a, b) => a.id - b.id);
        return db.select({ id: spaces.id, name: spaces.name }).from(directory).innerJoin(spaces, eq(spaces.id, directory.spaceId)).where(mine).orderBy(asc(spaces.id));
      },
      // A failure halfway, or the deletion of the account meanwhile, leaves a space that nobody finds.
      create: async (name, userId) => {
        const [space] = await db.insert(spaces).values({ name }).returning({ id: spaces.id });
        await objectOf(env, space!.id).create(userId);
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

// ask: what the page being answered asks first. Without it, and for what it does not say, each read is a query of its own.
export function d1Store(env: SpaceEnv, ask?: FirstAsk): { db: Db; store: Store } {
  const db = drizzle(env.DB, { schema: shared });
  const page = ask && new Page(env, ask);
  const auth = authDatabase(db, "sqlite", shared);
  const preferences = preferenceStore(db as unknown as Db);
  return { db: db as unknown as Db, store: {
      auth: page ? (options) => withSession(auth(options), page) : auth,
      reachesOf: (person, among) => d1ReachesOf(env, person, among, page),
      saveEvidence: saveEvidenceInD1(env),
      accounts: d1Accounts(env, (space) => objectOf(env, space)),
      isBlocked: async (userId) => {
        const user = (await page?.of(userId))?.signedIn?.user;
        return user ? user.blockedAt !== null : isPersonBlocked(db as unknown as Db, userId);
      },
      preferences: { ...preferences, read: async (userId) => {
        const user = (await page?.of(userId))?.signedIn?.user;
        return user ? readPreferences(user) : preferences.read(userId);
      } },
    },
  };
}

// Better Auth keeps deciding whether a session holds and when it is renewed: only where it reads the session changes.
function withSession(adapter: ReturnType<ReturnType<typeof authDatabase>>, page: Page): typeof adapter {
  return {
    ...adapter,
    findOne: async <T>(query: Parameters<typeof adapter.findOne>[0]): Promise<T | null> => {
      const [by] = query.where;
      if (query.model !== "session" || query.where.length !== 1 || by?.field !== "token" || !query.join?.user) return adapter.findOne<T>(query);
      const { signedIn } = await page.open(String(by.value));
      return signedIn ? ({ ...signedIn.session, user: signedIn.user } as T) : null;
    },
  };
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
        answerOf((await objectOf(env, id).visit(null, "eraseInviteAddresses", [madeBy])) as never);
        // An invite is stored a moment after its token, so the last ones are asked for again tomorrow.
        await db.delete(inviteTokens).where(and(eq(inviteTokens.spaceId, id), lte(inviteTokens.madeAt, new Date(madeBy.getTime() - DAY))));
      } catch (error) {
        failures.push({ space: id, error });
      }
    }
    if (failures.length > 0) throw new Error(`The addresses of old invites stay in: ${failures.map(({ space, error }) => `space ${space} (${describeError(error).message})`).join(", ")}`);
  };
