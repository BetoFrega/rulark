// Where each space of a person is, as D1 says it.
import { and, asc, eq, type SQL, sql } from "drizzle-orm";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import type { SpaceRow } from "./core/reach";
import { spaceMembers as directory, spacePrefixes, spaces } from "./db/shared-sqlite-schema";

export const rowColumns = { id: spaces.id, name: spaces.name, textKey: spaces.textKey, deletesAt: spaces.deletesAt, blockedAt: spaces.blockedAt };
export const rowOf = ({ id, name, textKey, deletesAt, blockedAt }: Omit<SpaceRow, "blocked"> & { blockedAt: Date | null }): SpaceRow => ({ id, name, textKey, deletesAt, blocked: blockedAt !== null });

// The spaces in these rows of the directory. First the one that has the product with this prefix, then the one the person chose
// last and their oldest, with the blocked ones after those. prefix: set on the space that has that product.
export const spacesWhere = (db: DrizzleD1Database<Record<string, unknown>>, rows: SQL | undefined, prefix: string | undefined, preferred = 0) =>
  db
    .select({ ...rowColumns, prefix: spacePrefixes.prefix })
    .from(directory)
    .innerJoin(spaces, eq(spaces.id, directory.spaceId))
    .leftJoin(spacePrefixes, and(eq(spacePrefixes.spaceId, directory.spaceId), eq(spacePrefixes.prefix, prefix?.trim().toUpperCase() ?? "")))
    .where(rows)
    .orderBy(asc(sql`${spacePrefixes.prefix} is null`), asc(sql`${spaces.blockedAt} is not null`), asc(sql`${directory.spaceId} <> ${preferred}`), asc(directory.spaceId));
