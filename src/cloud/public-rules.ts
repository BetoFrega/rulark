// What anyone may read of a public product without signing in (RULARK-208, RULARK-209). Every field is copied by name, so that
// nothing added to a Rule later becomes public by itself.
import { eq } from "drizzle-orm";
import { type Mark, type MarkName, markNames } from "../core/marks";
import { loadAll } from "../core/rules";
import { inSpace } from "../core/spaces";
import { type Encryption, textsOf, viewOf } from "../core/texts";
import type { Db } from "../db/client";
import { spaces } from "../db/schema";
import { products } from "../db/space-schema";

// The one public product, fixed in the code until a person can make one public in the web app (RULARK-205).
const PUBLIC = {
  // The maintainer's space, the first one.
  space: 1,
  product: "RULARK",
};

export interface PublicVersion {
  number: number;
  sentence: string;
  examples: string[];
  approvedAt: string;
  approvedBy: string | null;
}

export interface PublicRule {
  id: string;
  area: string;
  // The one in effect first.
  versions: [PublicVersion, ...PublicVersion[]];
  // Without the proofs: their addresses would name the team's repository.
  marks: Record<MarkName, Pick<Mark, "version" | "outdated"> | null>;
}

export interface Snapshot {
  readAt: string;
  // By Area and then by id.
  rules: PublicRule[];
}

export async function readPublicRules(db: Db, encryption: Encryption | undefined, now: Date): Promise<Snapshot> {
  const [space] = await db.select({ textKey: spaces.textKey }).from(spaces).where(eq(spaces.id, PUBLIC.space));
  const texts = await textsOf(db, PUBLIC.space, space!.textKey, encryption);
  const records = await inSpace(db, PUBLIC.space, (tx) => loadAll(viewOf(tx, { texts, visible: eq(products.restricted, false) }), eq(products.prefix, PUBLIC.product)));
  const rules = records.flatMap(({ rule, versions }): PublicRule[] => {
    if (rule.place !== "active") return [];
    const [current, ...earlier] = versions
      .flatMap((v) =>
        v.approvedAt === null || v.withdrawnAt !== null || v.replacedAt !== null
          ? []
          : [{ number: v.number, sentence: v.sentence, examples: v.examples, approvedAt: v.approvedAt.toISOString(), approvedBy: v.approvedBy }],
      )
      .reverse();
    if (!current) return [];
    const marks: PublicRule["marks"] = { merged: null, deployed: null, tested: null };
    for (const name of markNames) {
      const mark = rule.marks[name];
      if (mark) marks[name] = { version: mark.version, outdated: mark.outdated };
    }
    return [{ id: rule.id, area: rule.area, versions: [current, ...earlier], marks }];
  });
  // The records come in the order the Rules were created, which a stable sort keeps within an Area.
  return { readAt: now.toISOString(), rules: rules.sort((a, b) => a.area.localeCompare(b.area, "en")) };
}
