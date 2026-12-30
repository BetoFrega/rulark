import { sql } from "drizzle-orm";
import { integer } from "drizzle-orm/sqlite-core";

// The columns that both SQLite schemas repeat. Times are milliseconds.

// An id is never used again, as with a serial of PostgreSQL.
export const id = () => integer("id").primaryKey({ autoIncrement: true });
export const time = (column: string) => integer(column, { mode: "timestamp_ms" });
export const now = (column: string) => time(column).notNull().default(sql`(cast(unixepoch('subsec') * 1000 as integer))`);
