// The operator's way to delete a space (README, "Deleting a space"). The name has to match, so a wrong id erases nothing.
import pg from "pg";
import { and, eq, sql } from "drizzle-orm";
import { eraseSpace } from "../src/core/erase-space";
import { createDb } from "../src/db/client";
import { spaces } from "../src/db/schema";

const url = process.env.DATABASE_URL;
const [id, name] = process.argv.slice(2);
if (!url || !id || !name) throw new Error('Usage: DATABASE_URL=<connection string> npm run delete-space -- <id> "<name>"');

const client = new pg.Client({ connectionString: url });
await client.connect();
try {
  const db = createDb(client);
  const due = await db
    .update(spaces)
    .set({ deletesAt: sql`now()` })
    .where(and(eq(spaces.id, Number(id)), eq(spaces.name, name)))
    .returning({ id: spaces.id });
  if (due.length === 0) throw new Error(`No space has the id ${id} and the name ${name}. Nothing was deleted.`);
  await eraseSpace(db, due[0]!.id);
  console.log(`The space ${name} is deleted.`);
} finally {
  await client.end();
}
