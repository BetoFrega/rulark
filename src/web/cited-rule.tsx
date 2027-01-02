// Citations in a sentence, and the one view of a cited Rule, which the page's script shows below the line, in a panel or
// as a preview (RULARK-288 to 293).
import { citationParts, citedIds } from "../core/citations";
import { inEffectAt, type Rule, type RuleRecord, type RuleVersion } from "../core/rules";
import { type Filter, rulePath } from "./rule-index";

// Without the script, a citation is a link to the cited Rule.
export function Sentence({ text, filter }: { text: string; filter: Filter }) {
  return (
    <>
      {citationParts(text).map((part) =>
        typeof part === "string" ? (
          part
        ) : (
          <a class="cite" href={rulePath(part.id, filter)} data-cite={part.id}>
            {part.words}
          </a>
        ),
      )}
    </>
  );
}

// What the script shows for each citation the page holds, and for those inside what it shows, so nothing is loaded later.
export function CitedRules({ sentences, rules, filter }: { sentences: string[]; rules: Rule[]; filter: Filter }) {
  const byId = new Map(rules.map((r) => [r.id, r]));
  const cited = new Set(sentences.flatMap(citedIds));
  // A Set also visits what is added while it is walked.
  for (const id of cited) for (const next of citedIds(byId.get(id)?.approved?.sentence ?? "")) cited.add(next);
  return (
    <>
      {[...cited].flatMap((id) => {
        const rule = byId.get(id);
        if (!rule) return [];
        const { approved, waiting, pending, place } = rule;
        return (
          <template data-cited={id}>
            <p class="cited-state">
              <span class="id">{id}</span> <span>{approved ? `v${approved.number} approved` : "Nothing is decided yet"}</span>
              {waiting && <span>{`v${waiting.number} is approved and not in effect yet`}</span>}
              {pending && <span>{approved ? `A change waits, v${pending.number}` : `v${pending.number} waits for approval`}</span>}
              {place !== "active" && <span>{place === "icebox" ? "In the icebox" : "Archived"}</span>}
            </p>
            {approved && (
              <p class="cited-sentence">
                <Sentence text={approved.sentence} filter={filter} />
              </p>
            )}
            <p>
              <a href={rulePath(id, filter)}>Open {id}</a>
            </p>
          </template>
        );
      })}
    </>
  );
}

// The versions of the cited Rules that were in effect when a version was approved (RULARK-286).
export function citedAt(version: Pick<RuleVersion, "sentence">, at: Date, records: RuleRecord[]): string {
  const then = inEffectAt(records, at);
  return citedIds(version.sentence)
    .map((id) => (then.has(id) ? `${id} v${then.get(id)}` : `${id}, with nothing in effect`))
    .join(", ");
}
