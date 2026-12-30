// The tables of Rulark Cloud, for src/migration/copy.ts.
import type { Pair } from "../migration/copy";
import * as pg from "./schema";
import * as lite from "./sqlite-schema";

export const cloudTables: Pair[] = [
  [pg.waitlist, lite.waitlist],
  [pg.emails, lite.emails],
  [pg.agreements, lite.agreements],
  [pg.termsNotices, lite.termsNotices],
];
