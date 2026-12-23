import { wordDiff } from "./word-diff";

export interface ExampleDiff {
  // Examples of the earlier version with no counterpart in the later one.
  removed: string[];
  // The later version in its order. from is the earlier text of the same example, or null for an added one.
  items: { from: string | null; to: string }[];
  // Whether the examples in both versions, reworded ones included, are in another order.
  reordered: boolean;
}

export function exampleDiff(from: string[], to: string[]): ExampleDiff {
  // Which example of the earlier version each one of the later version was, by position.
  const origin = new Map<number, number>();
  const isFree = (i: number) => ![...origin.values()].includes(i);
  to.forEach((example, j) => {
    const same = from.findIndex((e, i) => e === example && isFree(i));
    if (same >= 0) origin.set(j, same);
  });
  // The rest pair with the example they share the most words with.
  const reworded = to
    .flatMap((example, j) => (origin.has(j) ? [] : from.flatMap((e, i) => (isFree(i) ? [{ i, j, shared: sharedWords(e, example) }] : []))))
    .filter(({ shared }) => shared > 0)
    .sort((a, b) => b.shared - a.shared);
  for (const { i, j } of reworded) if (isFree(i) && !origin.has(j)) origin.set(j, i);

  const positions = to.flatMap((_, j) => origin.get(j) ?? []);
  return {
    removed: from.filter((_, i) => isFree(i)),
    items: to.map((example, j) => ({ from: origin.has(j) ? from[origin.get(j)!]! : null, to: example })),
    reordered: positions.some((position, k) => k > 0 && position < positions[k - 1]!),
  };
}

// The share of words two texts have in common, or 0 when they are too different to show as one reworded text.
function sharedWords(from: string, to: string): number {
  const parts = wordDiff(from, to) ?? [];
  const count = (kind: string) => parts.filter((p) => p.kind === kind).reduce((n, p) => n + p.text.split(" ").length, 0);
  const kept = count("kept");
  return kept === 0 ? 0 : kept / (kept + count("removed") + count("added"));
}
