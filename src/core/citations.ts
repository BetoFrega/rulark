// A sentence cites another Rule as [words](SHOP-006) (RULARK-288). A bare id is plain text.
const CITATION = /\[([^[\]]+)\]\(([A-Za-z]{2,10}-\d+)\)/;

export interface Citation {
  words: string;
  id: string;
}

// The sentence in pieces: plain text and citations, in order.
export function citationParts(sentence: string): (string | Citation)[] {
  // With two groups, the split gives text, words and id, then text again.
  const pieces = sentence.split(CITATION);
  const parts: (string | Citation)[] = [];
  for (let i = 0; i < pieces.length; i += 3) {
    if (pieces[i]) parts.push(pieces[i]!);
    if (i + 2 < pieces.length) parts.push({ words: pieces[i + 1]!, id: pieces[i + 2]! });
  }
  return parts;
}

export function citedIds(sentence: string): string[] {
  return [...new Set(citationParts(sentence).flatMap((part) => (typeof part === "string" ? [] : part.id)))];
}

// As the list and titles show it: the words alone.
export function asWords(sentence: string): string {
  return citationParts(sentence)
    .map((part) => (typeof part === "string" ? part : part.words))
    .join("");
}
