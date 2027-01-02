// The Worker that moves Rulark Cloud from PostgreSQL to D1 and the objects, and back (docs/slices/cloudflare-migration.md). It takes the place of the
// Worker of Rulark Cloud during the move, so nobody writes meanwhile, and only the operator's command makes it do anything. Delete with
// PostgreSQL.
import { WorkerEntrypoint } from "cloudflare:workers";
import type { BatchItem } from "drizzle-orm/batch";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { listRuleRecords } from "../core/rules";
import { readableTexts, textsOf, viewOf } from "../core/texts";
import type { Db } from "../db/client";
import * as shared from "../db/shared-sqlite-schema";
import { openSpaceDatabase } from "../db/space-sqlite";
import type { D1Env } from "../entry/d1-worker";
import { openPostgres } from "../entry/worker";
import { describeError } from "../log";
import { type Kept, keptByD1, keptIn, writeBack } from "../migration/back";
import { check, type Checked, digestsOf, readTables, refuseUsed, sharedTables, type Source, sourcesOf, write } from "../migration/copy";
import { cloudTables } from "./copy";
import { Space as CloudSpace } from "./d1-worker";

// The Worker it takes the place of has this class too, and Cloudflare refuses a Worker that leaves out a class with objects.
export { PersonLimit } from "./d1-worker";

export interface Report extends Checked {
  spaces: number;
  // How many Rules opened, with every text in their history.
  rules: number;
}

const OF_D1 = "copy of D1";
const sharedPairs = [...sharedTables, ...cloudTables];
const sharedSources: Source[] = sharedPairs.map((pair) => ({ pair }));
const backSources: Source[] = keptByD1(sharedPairs).map((pair) => ({ pair }));

async function withPostgres<T>(env: D1Env, work: (db: Db) => Promise<T>): Promise<T> {
  const { db, close } = await openPostgres(env);
  try {
    return await work(db);
  } finally {
    await close();
  }
}

export class Space extends CloudSpace {
  get #space(): number {
    return Number(this.ctx.id.name);
  }

  // Does nothing in an object that already has rows, so that a run that stopped can start again.
  async copy(): Promise<void> {
    const tables = await withPostgres(this.env as D1Env, (db) => readTables(db, sourcesOf(this.#space)));
    const own = await openSpaceDatabase(this.ctx.storage);
    const digests = await digestsOf(tables);
    await write(own, tables, (statements) =>
      // eslint-disable-next-line no-restricted-syntax -- an object holds a transaction through its storage
      this.ctx.storage.transaction(async () => {
        for (const statement of statements()) await statement;
        await this.remember(digests);
      }),
    );
  }

  // Opens every text too: the Rules are read as the app reads them.
  async check(back = false): Promise<Checked & { rules: number }> {
    const own = await openSpaceDatabase(this.ctx.storage);
    const d1 = drizzle(this.env.DB);
    const [space] = await d1.select({ textKey: shared.spaces.textKey }).from(shared.spaces).where(eq(shared.spaces.id, this.#space));
    const open = async () => {
      // textsOf makes a key for a space without one, and a check changes nothing.
      const texts = space?.textKey ? await textsOf(d1 as unknown as Db, this.#space, space.textKey, this.settings().encryption) : readableTexts;
      return listRuleRecords(viewOf(own as unknown as Db, { texts, visible: undefined }));
    };
    const { rows, different } = await withPostgres(this.env as D1Env, (db) => check(db, own, sourcesOf(this.#space), back));
    // The error names the place of the text that does not open, never the text. A rehearsal without the master key says so here.
    const rules = await open().catch((error: unknown) => {
      different.push(describeError(error).message);
      return [];
    });
    return { rows, different: different.map((line) => `space ${this.#space}: ${line}`), rules: rules.length };
  }

  async kept(): Promise<Kept[]> {
    return keptIn(await openSpaceDatabase(this.ctx.storage), sourcesOf(this.#space));
  }

  async refuseUsed(): Promise<void> {
    const own = await openSpaceDatabase(this.ctx.storage);
    await refuseUsed(own, sourcesOf(this.#space), await this.remembered());
  }

  // The digests of what was copied. An object of its own keeps those of D1, which has no table for it.
  async remember(digests: string[]): Promise<void> {
    await this.ctx.storage.put("copied", digests);
  }

  remembered(): Promise<string[] | undefined> {
    return this.ctx.storage.get<string[]>("copied");
  }

  async reset(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}

export class Operator extends WorkerEntrypoint<D1Env> {
  // Keeps every row of PostgreSQL as it is and changes nothing there. After a failure, the same call goes on from where it stopped.
  async copy(): Promise<Report> {
    const d1 = drizzle(this.env.DB);
    const tables = await withPostgres(this.env, (db) => readTables(db, sharedSources));
    const digests = await digestsOf(tables);
    await write(d1, tables, async (statements) => {
      await this.#object(OF_D1).remember(digests);
      await d1.batch(statements() as unknown as [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]]);
    });
    for (const { id } of await this.#spaces()) await this.#object(id).copy();
    return this.check();
  }

  // Reads PostgreSQL again, so it also finds what was written there while the copy ran.
  // back: after back, which changes what PostgreSQL has to hold.
  async check(back = false): Promise<Report> {
    const report: Report = { spaces: 0, rules: 0, ...(await withPostgres(this.env, (db) => check(db, drizzle(this.env.DB), back ? backSources : sharedSources, back))) };
    for (const { id } of await this.#spaces()) {
      const { rows, rules, different } = await this.#object(id).check(back);
      report.spaces++;
      report.rows += rows;
      report.rules += rules;
      report.different.push(...different);
    }
    return report;
  }

  // The way back: HYPERDRIVE leads to a PostgreSQL database that was just made and migrated, and gets what D1 and the objects hold.
  async back(): Promise<Report> {
    const kept = await keptIn(drizzle(this.env.DB), backSources);
    await withPostgres(this.env, (db) => writeBack(db, keptByD1(sharedPairs), kept, (space) => this.#object(space).kept()));
    return this.check(true);
  }

  // Empties D1 and the objects, for a copy that PostgreSQL left behind. Refuses once somebody wrote in them.
  async reset(): Promise<void> {
    const d1 = drizzle(this.env.DB);
    const spaces = await this.#spaces();
    await refuseUsed(d1, sharedSources, await this.#object(OF_D1).remembered());
    for (const { id } of spaces) await this.#object(id).refuseUsed();
    for (const { id } of spaces) await this.#object(id).reset();
    // Last, because it says where the objects are, and the rows that others refer to after those.
    const [first, ...rest] = sharedSources.map(({ pair: [, to] }) => d1.delete(to)).reverse();
    await d1.batch([first!, ...rest]);
    await this.#object(OF_D1).reset();
  }

  #spaces() {
    return drizzle(this.env.DB).select({ id: shared.spaces.id }).from(shared.spaces).orderBy(shared.spaces.id);
  }

  #object(space: number | typeof OF_D1) {
    return this.env.SPACE.getByName(String(space), { locationHint: "enam" }) as unknown as Pick<Space, "copy" | "check" | "kept" | "refuseUsed" | "reset" | "remember" | "remembered">;
  }
}

export default {
  fetch: () => new Response("Rulark is moving to a new database. Try again in a few minutes.\n", { status: 503, headers: { "retry-after": "300", "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } }),
};
