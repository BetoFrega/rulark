import type { Priority, Rule, RuleVersion } from "../core/rules";

// What the person narrowed the list of Rules to. It travels in the URL, so it survives opening a Rule or acting on one.
export interface Filter {
  text: string;
  openQuestions: boolean;
  // The prefix of the only product to show; empty for all of them.
  product: string;
}

export const noFilter: Filter = { text: "", openQuestions: false, product: "" };

export const groups = [
  { id: "waiting", name: "Waiting for approval", empty: "No Rule waits for approval.", holds: (r: Rule) => r.place === "active" && r.pending !== null },
  // A Rule with a pending change is here too, since its approved version stays in effect.
  { id: "in-effect", name: "In effect", empty: "No Rule is in effect yet.", holds: (r: Rule) => r.place === "active" && r.approved !== null },
  { id: "icebox", name: "Icebox", empty: "No Rule is in the icebox.", holds: (r: Rule) => r.place === "icebox" },
  { id: "archived", name: "Archived", empty: "No Rule is archived.", holds: (r: Rule) => r.place === "archived" },
] as const;
export type Group = (typeof groups)[number];

export const priorityNames: Record<Priority, string> = { high: "High", normal: "Normal", low: "Low" };

// The version waiting for a decision, if any, and the one in effect, if any.
export function currentVersions(rule: Rule): RuleVersion[] {
  return [rule.pending, rule.approved].filter((v) => v !== null);
}

export function openQuestions(rule: Rule): number {
  return currentVersions(rule).flatMap((v) => v.questions).filter((q) => !q.answeredAt).length;
}

export function isFiltering(filter: Filter): boolean {
  return filter.text !== "" || filter.openQuestions || filter.product !== "";
}

export function ofProduct(rule: Rule, { product }: Filter): boolean {
  return product === "" || rule.product.prefix === product;
}

export function matches(rule: Rule, filter: Filter): boolean {
  const { text, openQuestions: onlyOpen } = filter;
  if (!ofProduct(rule, filter)) return false;
  if (onlyOpen && openQuestions(rule) === 0) return false;
  const searched = [rule.id, rule.area, ...currentVersions(rule).flatMap((v) => [v.sentence, v.reason ?? "", ...v.examples])];
  return searched.some((s) => s.toLowerCase().includes(text.toLowerCase()));
}

// The Rule to open when the person names none: the first one in the order the list shows them.
export function firstListed(rules: Rule[]): Rule | undefined {
  return groups.flatMap((g) => rules.filter(g.holds))[0];
}

// The next Rule to review after this one, decided or not: the first one waiting below it in the list, or else from the top.
export function nextWaiting(rules: Rule[], id: string, filter: Filter): Rule | undefined {
  const at = rules.findIndex((r) => r.id === id);
  return [...rules.slice(at + 1), ...rules.slice(0, at)].find((r) => groups[0].holds(r) && matches(r, filter));
}

export function rulePath(id: string, filter: Filter, extra: Record<string, string> = {}): string {
  return withQuery(`/rules/${id}`, filter, extra);
}

export function withQuery(path: string, filter: Filter, extra: Record<string, string> = {}): string {
  const query = new URLSearchParams({ ...filterFields(filter), ...extra }).toString();
  return query ? `${path}?${query}` : path;
}

export function filterFields({ text, openQuestions: onlyOpen, product }: Filter): Record<string, string> {
  return { ...(text && { q: text }), ...(onlyOpen && { questions: "open" }), ...(product && { product }) };
}

// The filter in the query of a link. A repeated field counts once, by its first value.
export function filterInQuery(params: URLSearchParams): Filter {
  return readFilter(Object.fromEntries([...params].reverse()));
}

export function readFilter(fields: Record<string, unknown>): Filter {
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  return { text: text(fields.q), openQuestions: fields.questions === "open", product: text(fields.product).toUpperCase() };
}
