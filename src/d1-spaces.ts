// The spaces of a Rulark on Cloudflare: D1 says where each one is, and its Durable Object answers (src/space-object.ts).
import { and, asc, eq, inArray, lte, type SQL, sql } from "drizzle-orm";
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
import type { Outcome, SpaceEnv } from "./space-object";

const { inviteTokens, spaceMembers: directory, spacePrefixes, spaces } = shared;

export const FIRST_SPACE = 1;

// Every space is in the eastern United States, next to D1. Only the first call to an object counts.
const objectOf = ({ SPACE }: SpaceEnv, space: number) => SPACE.getByName(String(space), { locationHint: "enam" });

const rowColumns = { id: spaces.id, name: spaces.name, textKey: spaces.textKey, deletesAt: spaces.deletesAt, blockedAt: spaces.blockedAt };
const rowOf = ({ blockedAt, ...space }: Omit<SpaceRow, "blocked"> & { blockedAt: Date | null }): SpaceRow => ({ ...space, blocked: blockedAt !== null });

const answerOf = (outcome: Exclude<Outcome, { absent: true }>): never => {
  if ("refusal" in outcome) throw errorOf(outcome.refusal);
  return outcome.answer as never;
};

// preferred: the space the person chose last, which may not be theirs anymore. only: for an agent, the only spaces it reaches,
// among those of the person.
export function d1ReachesOf(env: SpaceEnv, person: Person, { preferred, only }: { preferred?: number; only?: readonly number[] } = {}): (via: Origin) => Reach {
  const db = drizzle(env.DB);
  const mine = and(eq(directory.userId, person.userId ?? ""), only && among(directory.spaceId, only));

  async function locate({ id, prefix }: Wanted): Promise<{ space: SpaceRow; byPrefix: boolean } | undefined> {
    if (person.userId === null) {
      if (id !== undefined && id !== FIRST_SPACE) return undefined;
      const [first] = await db.select(rowColumns).from(spaces).where(eq(spaces.id, FIRST_SPACE));
      return { space: { ...rowOf(first!), blocked: false }, byPrefix: false };
    }
    const [found] = await db
      .select({ ...rowColumns, prefix: spacePrefixes.prefix })
      .from(directory)
      .innerJoin(spaces, eq(spaces.id, directory.spaceId))
      .leftJoin(spacePrefixes, and(eq(spacePrefixes.spaceId, directory.spaceId), eq(spacePrefixes.prefix, prefix?.trim().toUpperCase() ?? "")))
      .where(and(mine, id === undefined ? undefined : eq(directory.spaceId, id)))
      .orderBy(asc(sql`${spacePrefixes.prefix} is null`), asc(sql`${spaces.blockedAt} is not null`), asc(sql`${directory.spaceId} <> ${preferred ?? 0}`), asc(directory.spaceId))
      .limit(1);
    if (!found) return undefined;
    const { prefix: led, ...space } = found;
    return { space: rowOf(space), byPrefix: led !== null };
  }

  return reachThrough(
    {
      enter: (async (wanted, via, name, args) => {
        for (;;) {
          const found = await locate(wanted);
          if (!found && wanted.id !== undefined) throw new NotInSpace();
          if (!found) throw new NoSpace();
          if (found.space.blocked) throw new SpaceBlocked(found.space.name);
          const outcome: Outcome = await objectOf(env, found.space.id).enter(found.space, person, via, name, args(found.byPrefix));
          // The directory no longer lists that space, so the next turn finds another one.
          if (!("absent" in outcome)) return answerOf(outcome);
        }
      }) as Parameters<typeof reachThrough>[0]["enter"],
      visit: (async (through, name, ...args) => {
        const led: SQL = "id" in through ? eq(spaces.id, through.id) : inArray(spaces.id, db.select({ id: inviteTokens.spaceId }).from(inviteTokens).where(eq(inviteTokens.tokenHash, await hashOf(through.invite))));
        const [space] = await db.select(rowColumns).from(spaces).where(led);
        if (!space) throw "id" in through ? new InvalidMember(DELETION_LINK_GONE) : new InvalidInvite(NO_LONGER_VALID);
        return answerOf((await objectOf(env, space.id).visit(space.deletesAt, name, args)) as never);
      }) as Parameters<typeof reachThrough>[0]["visit"],
      shared: (work) => work(db as unknown as Db),
      list: async () => (person.userId === null ? [] : db.select({ id: spaces.id, name: spaces.name }).from(directory).innerJoin(spaces, eq(spaces.id, directory.spaceId)).where(mine).orderBy(asc(spaces.id))),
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

// What createApp works on.
export function d1Store(env: SpaceEnv): { db: Db; store: Store } {
  const db = drizzle(env.DB, { schema: shared });
  return { db: db as unknown as Db, store: { auth: authDatabase(db, "sqlite", shared), reachesOf: (person, among) => d1ReachesOf(env, person, among), saveEvidence: saveEvidenceInD1(env), accounts: d1Accounts(env, (space) => objectOf(env, space)) } };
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
