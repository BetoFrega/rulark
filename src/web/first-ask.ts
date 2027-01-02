// What a request asks first, as it says itself. The store on Cloudflare answers it together with the sign-in, in one call
// across the ocean (ADR 0010). Whatever else a request asks goes as a call of its own, so a page missing here is only slower.
import { parse } from "hono/utils/cookie";
import { decodeJwt } from "jose";
import { prefixOf } from "../core/rules";
import { type Call, calls } from "../core/space-actions";
import { type Filter, filterInQuery } from "./rule-index";

export interface FirstAsk {
  // The space the person chose last on this browser. 0: none.
  preferred: number;
  // The space that has the product with this prefix, and the action a page runs there.
  act?: { prefix: string | undefined; call?: Call<unknown> };
  // Whether the request counts in the limit of its person (RULARK-033).
  counted: boolean;
}

// What a request brings that says what to read ahead. A page or a form: what it asks first. agent: whose token an agent sent, not
// verified yet, so it only says what to read.
export type Ahead = FirstAsk | { agent: { userId: string; clientId: string } };

export const SPACE_COOKIE = "rulark_space";

// The space that a form, an address or the cookie names. 0 is no space, so one that names none changes nothing.
export function readSpace(field: unknown): number {
  return typeof field === "string" && /^\d{1,9}$/.test(field) ? Number(field) : 0;
}

// The product that leads to the space of the list, or of the Rule open beside it.
export const prefixAsked = (id: string | undefined, filter: Filter): string | undefined => (id === undefined ? filter.product || filter.everyProduct || undefined : prefixOf(id));

// What everyone signed in asks for, past requireSignIn. Signing out and the pages that open without signing in are not here.
const COUNTED = /^\/(?:(?:rules|archive|settings|products|spaces|members|invites|agents|preferences|account|consent|join|delete-space)(?:\/|$)|$)/;

// A form runs no action first, because what it changes comes before.
export function firstAskOf(request: Request): Ahead | undefined {
  const { pathname, searchParams } = new URL(request.url);
  if (pathname === "/mcp") return agentOf(request.headers.get("authorization"));
  const preferred = readSpace(parse(request.headers.get("cookie") ?? "", SPACE_COOKIE)[SPACE_COOKIE]);
  const counted = COUNTED.test(pathname);
  const changed = /^\/rules\/([^/]+)/.exec(pathname)?.[1];
  if (request.method !== "GET") return { preferred, counted, ...(changed && { act: { prefix: prefixOf(changed) } }) };
  const product = /^\/settings\/products\/([^/]+)$/.exec(pathname)?.[1];
  if (product) return { preferred, counted, act: { prefix: product.toUpperCase(), call: calls.listCountedProducts() } };
  const rules = /^\/(?:rules\/([^/]+))?$/.exec(pathname);
  return { preferred, counted, ...(rules && { act: { prefix: prefixAsked(rules[1], filterInQuery(searchParams)), call: calls.overview() } }) };
}

function agentOf(authorization: string | null): Ahead | undefined {
  try {
    const { sub, azp, client_id } = decodeJwt((authorization ?? "").replace(/^Bearer /i, ""));
    const clientId = azp ?? client_id;
    return typeof sub === "string" && typeof clientId === "string" ? { agent: { userId: sub, clientId } } : undefined;
  } catch {
    return undefined;
  }
}
