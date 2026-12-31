export interface DiffPart {
  kind: "kept" | "removed" | "added";
  text: string;
}

// Below this share of words in common, marking word by word is harder to read than the two whole texts.
const MIN_KEPT = 0.45;
// Comparing takes time and memory in proportion to the product of the two lengths.
const MAX_COMPARISONS = 1_000_000;

// What changed between two texts, word by word, or null when the reader is better served by both whole texts.
export function wordDiff(from: string, to: string): DiffPart[] | null {
  const a = words(from);
  const b = words(to);
  if (a.length * b.length > MAX_COMPARISONS) return null;
  // common[i][j] is how many words a from i on and b from j on have in common, in order.
  const common = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      common[i]![j] = a[i] === b[j] ? common[i + 1]![j + 1]! + 1 : Math.max(common[i + 1]![j]!, common[i]![j + 1]!);
    }
  }
  if (common[0]![0]! < MIN_KEPT * Math.max(a.length, b.length)) return null;

  const parts: DiffPart[] = [];
  let removed: string[] = [];
  let added: string[] = [];
  let kept: string[] = [];
  const push = (kind: DiffPart["kind"], list: string[]) => list.length > 0 && parts.push({ kind, text: list.join(" ") });
  const endKept = () => {
    push("kept", kept);
    kept = [];
  };
  const endChange = () => {
    push("removed", removed);
    push("added", added);
    removed = [];
    added = [];
  };
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      endChange();
      kept.push(a[i]!);
      i++;
      j++;
    } else {
      endKept();
      if (j === b.length || (i < a.length && common[i + 1]![j]! >= common[i]![j + 1]!)) removed.push(a[i++]!);
      else added.push(b[j++]!);
    }
  }
  endChange();
  endKept();
  // The texts differ only in spacing, which the parts cannot show.
  return parts.some((p) => p.kind !== "kept") ? parts : null;
}

// A citation is one word, whatever the spaces in it, so a change of the id marks it (RULARK-288).
function words(text: string): string[] {
  return text.match(/[^\s[]*\[[^[\]]+\]\([A-Za-z]{2,10}-\d+\)\S*|\S+/g) ?? [];
}
