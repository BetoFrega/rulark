// What anyone may read of Rulark's own Rules without signing in (CLOUD-017). Every field is copied by name, so that
// nothing added to a Rule later becomes public by itself.
import { eq } from "drizzle-orm";
import { type Marks, markNames } from "../core/marks";
import { loadAll } from "../core/rules";
import { inSpace } from "../core/spaces";
import { type Encryption, textsOf, withTexts } from "../core/texts";
import type { Db } from "../db/client";
import { spaces } from "../db/schema";
import { products } from "../db/space-schema";

// Fixed in the code, so that no setting and no person of another space can open a product.
const PUBLIC = {
  // The maintainer's space, the first one.
  space: 1,
  product: "RULARK",
  maintainer: "BetoFrega",
  // A mark links to its proof, so only proofs in the public repository are shown.
  proofs: "https://github.com/betofrega/rulark/",
};

export interface PublicVersion {
  number: number;
  sentence: string;
  examples: string[];
  approvedAt: string;
  // Only the maintainer's login is public.
  approvedBy: string | null;
}

export interface PublicRule {
  id: string;
  area: string;
  // The one in effect first.
  versions: [PublicVersion, ...PublicVersion[]];
  marks: Marks;
}

export interface Snapshot {
  readAt: string;
  // By Area and then by id.
  rules: PublicRule[];
}

export async function readPublicRules(db: Db, encryption: Encryption | undefined, now: Date): Promise<Snapshot> {
  const [space] = await db.select({ textKey: spaces.textKey }).from(spaces).where(eq(spaces.id, PUBLIC.space));
  if (!space) return { readAt: now.toISOString(), rules: [] };
  const texts = await textsOf(db, PUBLIC.space, space.textKey, encryption);
  const records = await inSpace(db, PUBLIC.space, (tx) => loadAll(withTexts(tx, texts), eq(products.prefix, PUBLIC.product)));
  const rules = records.flatMap(({ rule, versions }): PublicRule[] => {
    if (rule.place !== "active") return [];
    const [current, ...earlier] = versions
      .flatMap((v) =>
        v.approvedAt === null || v.withdrawnAt !== null || v.replacedAt !== null
          ? []
          : [{ number: v.number, sentence: v.sentence, examples: v.examples, approvedAt: v.approvedAt.toISOString(), approvedBy: v.approvedBy === PUBLIC.maintainer ? v.approvedBy : null }],
      )
      .reverse();
    if (!current) return [];
    const marks: Marks = { merged: null, deployed: null, tested: null };
    for (const name of markNames) {
      const mark = rule.marks[name];
      if (mark?.url.toLowerCase().startsWith(PUBLIC.proofs)) marks[name] = { version: mark.version, url: mark.url, outdated: mark.outdated };
    }
    return [{ id: rule.id, area: rule.area, versions: [current, ...earlier], marks }];
  });
  // The records come in the order the Rules were created, which a stable sort keeps within an Area.
  return { readAt: now.toISOString(), rules: rules.sort((a, b) => a.area.localeCompare(b.area, "en")) };
}
