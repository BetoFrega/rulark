import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import type { Tx } from "./rules";

// The database function refuses a space whose deletion is not due, and erases all of it: its schema and its shared rows,
// except the prefixes of its products, which stay reserved (RULARK-058).
export async function eraseSpace(db: Db | Tx, space: number): Promise<void> {
  await db.execute(sql`select rulark_erase_space(${space})`);
}
