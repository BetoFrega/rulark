import { mentions, normalizeRuleId, openQuestions, type Priority, type Rule } from "../core/rules";

// What the person narrowed the list of Rules to. It travels in the URL, so it survives opening a Rule or acting on one.
export interface Filter {
  text: string;
  openQuestions: boolean;
  agentWrote: boolean;
  markedForRefinement: boolean;
  // The prefix of the only product to show. Empty when the address names none, which the list reads as the product of
  // the Rule it opens, unless the person asked for every product.
  product: string;
  // Set when the person asked for every product: the prefix of one of them, which says whose space that is.
  everyProduct: string;
  // The only Area to show, by its exact name; empty for all of them.
  area: string;
  // The only Rules to show, which a link chose (RULARK-307); empty for all of them.
  chosen: string[];
}

export const noFilter: Filter = { text: "", openQuestions: false, agentWrote: false, markedForRefinement: false, product: "", everyProduct: "", area: "", chosen: [] };

export const groups = [
  { id: "waiting", name: "Waiting for approval", empty: "No Rule waits for approval.", holds: (r: Rule) => r.place === "active" && r.pending !== null },
  // A Rule with a pending change is here too, since its approved version stays in effect.
  { id: "in-effect", name: "In effect", empty: "No Rule is in effect yet.", holds: (r: Rule) => r.place === "active" && r.approved !== null },
  { id: "icebox", name: "Icebox", empty: "No Rule is in the icebox.", holds: (r: Rule) => r.place === "icebox" },
  { id: "archived", name: "Archived", empty: "No Rule is archived.", holds: (r: Rule) => r.place === "archived" },
] as const;
export type Group = (typeof groups)[number];

export const priorityNames: Record<Priority, string> = { high: "High", normal: "Normal", low: "Low" };

export function isFiltering(filter: Filter): boolean {
  return filter.text !== "" || filter.openQuestions || filter.agentWrote || filter.markedForRefinement || filter.product !== "" || filter.area !== "" || filter.chosen.length > 0;
}

// Whether the Rule is of the product and Area the list is narrowed to, which is what its other filters count and search.
function inScope(rule: Rule, { product, area }: Filter): boolean {
  return (product === "" || rule.product.prefix === product) && (area === "" || rule.area === area);
}

// Whether the text the person has to judge, the one waiting or else the one in effect, is one an agent says it wrote
// without the person asking for that change (RULARK-125). An unrecorded origin is not one.
export function agentWrote(rule: Rule): boolean {
  const via = (rule.pending ?? rule.approved)!.createdVia;
  return via === "step" || via === "unasked";
}

export function matches(rule: Rule, filter: Filter): boolean {
  const { text, openQuestions: onlyOpen } = filter;
  if (!inScope(rule, filter)) return false;
  if (filter.chosen.length > 0 && !filter.chosen.includes(rule.id)) return false;
  if (onlyOpen && openQuestions(rule).length === 0) return false;
  if (filter.agentWrote && !agentWrote(rule)) return false;
  if (filter.markedForRefinement && !rule.refinement) return false;
  return mentions(rule, text);
}

// The list of a space with several products shows one of them: the one of the Rule the person named, or else the one
// of the Rule it opens. An Area of the product left behind goes with it.
export function oneProduct(rules: Rule[], filter: Filter, named: Rule | undefined): Filter {
  // Chosen Rules can be of several products, so their list is not kept to one.
  if (filter.everyProduct || filter.chosen.length > 0 || new Set(rules.map((r) => r.product.prefix)).size < 2) return filter;
  const product = (named ?? (filter.product ? undefined : firstListed(rules.filter((r) => matches(r, filter)))))?.product.prefix;
  if (product === undefined || product === filter.product) return filter;
  return { ...filter, product, area: filter.product ? "" : filter.area };
}

// The Rule to open when the person names none: the first one in the order the list shows them.
export function firstListed(rules: Rule[]): Rule | undefined {
  return groups.flatMap((g) => rules.filter(g.holds))[0];
}

// Where a Rule stands among the ones waiting that the filter shows, in the order of the list.
export function waitingPosition(rules: Rule[], id: string, filter: Filter): string | undefined {
  const waiting = rules.filter((r) => groups[0].holds(r) && matches(r, filter));
  const at = waiting.findIndex((r) => r.id === id);
  return at < 0 ? undefined : `${at + 1} of ${waiting.length} waiting`;
}

// The next Rule to review after this one, decided or not (RULARK-295): one of its Area while another waits there, so a
// person finishes a subject before changing to another. Either way the first below it in the list, or else from the top.
// After an approval, one marked for refinement is passed over, since it cannot be approved.
export function nextWaiting(rules: Rule[], id: string, filter: Filter, approved = false): Rule | undefined {
  const at = rules.findIndex((r) => r.id === id);
  const open = rules[at];
  const waiting = [...rules.slice(at + 1), ...rules.slice(0, at)].filter((r) => groups[0].holds(r) && matches(r, filter) && !(approved && r.refinement));
  return waiting.find((r) => r.product.prefix === open?.product.prefix && r.area === open.area) ?? waiting[0];
}

export function rulePath(id: string, filter: Filter, extra: Record<string, string> = {}): string {
  return withQuery(`/rules/${id}`, filter, extra);
}

export function withQuery(path: string, filter: Filter, extra: Record<string, string> = {}): string {
  const query = new URLSearchParams({ ...filterFields(filter), ...extra }).toString();
  return query ? `${path}?${query}` : path;
}

export function filterFields({ text, openQuestions: onlyOpen, agentWrote: onlyAgent, markedForRefinement, product, everyProduct, area, chosen }: Filter): Record<string, string> {
  return { ...(text && { q: text }), ...(onlyOpen && { questions: "open" }), ...(onlyAgent && { written: "agent" }), ...(markedForRefinement && { refinement: "marked" }), ...(product && { product }), ...(everyProduct && { all: everyProduct }), ...(area && { area }), ...(chosen.length > 0 && { rules: chosen.join(",") }) };
}

// The filter in the query of a link. A repeated field counts once, by its first value.
export function filterInQuery(params: URLSearchParams): Filter {
  return readFilter(Object.fromEntries([...params].reverse()));
}

export function readFilter(fields: Record<string, unknown>): Filter {
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const everyProduct = text(fields.all).toUpperCase();
  return { text: text(fields.q), openQuestions: fields.questions === "open", agentWrote: fields.written === "agent", markedForRefinement: fields.refinement === "marked", product: everyProduct ? "" : text(fields.product).toUpperCase(), everyProduct, area: text(fields.area), chosen: chosenRules(text(fields.rules)) };
}

// The ids in a link's list, each once. What is not an id stays, to be counted among the Rules not shown.
function chosenRules(list: string): string[] {
  const ids = list.split(",").map((id) => id.trim().toUpperCase()).filter(Boolean);
  return [...new Set(ids.map(asWritten))];
}

function asWritten(id: string): string {
  try {
    return normalizeRuleId(id);
  } catch {
    return id;
  }
}
