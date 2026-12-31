// What a page asks first, as its request says it. The store on Cloudflare answers it together with the sign-in, in one call
// across the ocean (ADR 0010). Whatever else a page asks goes as a call of its own, so a page missing here is only slower.
import { parse } from "hono/utils/cookie";
import { prefixOf } from "../core/rules";
import { type Call, calls } from "../core/space-actions";
import { type Filter, filterInQuery } from "./rule-index";

export interface FirstAsk {
  // The space the person chose last on this browser. 0: none.
  preferred: number;
  // The action the page runs, on the space that has the product with this prefix.
  act?: { prefix: string | undefined; call: Call<unknown> };
}

export const SPACE_COOKIE = "rulark_space";

// The space that a form, an address or the cookie names. 0 is no space, so one that names none changes nothing.
export function readSpace(field: unknown): number {
  return typeof field === "string" && /^\d{1,9}$/.test(field) ? Number(field) : 0;
}

// The product that leads to the space of the list, or of the Rule open beside it.
export const prefixAsked = (id: string | undefined, filter: Filter): string | undefined => (id === undefined ? filter.product || filter.everyProduct || undefined : prefixOf(id));

// Undefined for a request that is not a page: it can change what the answers say.
export function firstAskOf(request: Request): FirstAsk | undefined {
  if (request.method !== "GET") return undefined;
  const { pathname, searchParams } = new URL(request.url);
  const preferred = readSpace(parse(request.headers.get("cookie") ?? "", SPACE_COOKIE)[SPACE_COOKIE]);
  const product = /^\/settings\/products\/([^/]+)$/.exec(pathname)?.[1];
  if (product) return { preferred, act: { prefix: product.toUpperCase(), call: calls.listCountedProducts() } };
  const rules = /^\/(?:rules\/([^/]+))?$/.exec(pathname);
  return { preferred, ...(rules && { act: { prefix: prefixAsked(rules[1], filterInQuery(searchParams)), call: calls.overview() } }) };
}
