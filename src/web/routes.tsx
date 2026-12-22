import { type Context, type ErrorHandler, Hono } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { approveRule, getRuleWithHistory, InvalidRule, listFullRules, NothingToApprove, PendingChanged, RuleNotFound } from "../core/rules";
import type { Db } from "../db/client";
import { describeError, type Log } from "../log";
import { type ApproveResult, MessagePage, RuleListPage, RulePage } from "./pages";

// The Node entries have no login, so every approval made there is recorded under this name (ADR 0002, ticket 03).
export const LOCAL_APPROVER = "local user";

// approver: who signs an approval, set by app.ts for every request that reaches the web app.
export type WebEnv = { Variables: { approver: string } };

export function createWebApp({ db, log }: { db: Db; log: Log }): Hono<WebEnv> {
  const web = new Hono<WebEnv>();
  // A page on another site must not be able to submit the Approve form to this server.
  web.use(csrf());

  web.get("/", async (c) => {
    const { result: outcome, rule: ruleId } = c.req.query();
    const rules = await listFullRules(db);
    return c.html(<RuleListPage rules={rules} result={ruleId && isApproveResult(outcome) ? { ruleId, outcome } : undefined} />);
  });

  web.get("/rules/:id", async (c) => {
    const result = c.req.query("result");
    const { rule, history } = await getRuleWithHistory(db, c.req.param("id"));
    return c.html(<RulePage rule={rule} history={history} result={isApproveResult(result) ? result : undefined} />);
  });

  web.post("/rules/:id/approve", async (c) => {
    const form = await c.req.parseBody();
    // A form that does not say what was reviewed approves nothing; the page then shows the change to review.
    const reviewed = reviewedShape.safeParse(typeof form.reviewed === "string" ? safeJson(form.reviewed) : undefined).data;
    let ruleId: string;
    let result: ApproveResult = "approved";
    try {
      ruleId = (await approveRule(db, c.req.param("id"), { by: c.get("approver"), reviewed })).id;
    } catch (error) {
      if (error instanceof NothingToApprove) result = "nothing-to-approve";
      else if (error instanceof PendingChanged) result = "pending-changed";
      else throw error;
      ruleId = error.ruleId;
    }
    return c.redirect(form.from === "list" ? `/?result=${result}&rule=${ruleId}` : `/rules/${ruleId}?result=${result}`, 303);
  });

  web.onError(errorPage(log));

  return web;
}

// For every web page, the sign-in pages included: a sub-app's onError applies only to its own routes.
export function errorPage(log: Log): ErrorHandler {
  return (error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof RuleNotFound || error instanceof InvalidRule) {
      return c.html(<MessagePage title="Rule not found" message={`There is no Rule with the id ${c.req.param("id")}.`} />, 404);
    }
    log("web.request_failed", { method: c.req.method, path: c.req.path, ruleId: c.req.param("id"), error: describeError(error) });
    return c.html(<MessagePage title="Something went wrong" message="The server could not complete this request, and its log has the details. Try again." />, 500);
  };
}

export const TOO_MANY_REQUESTS = "Too many requests. Try again in a minute.";

// For a browser over the rate limit on the routes anyone can call (src/app.ts).
export function tooManyRequestsPage(c: Context) {
  return c.html(<MessagePage title="Too many requests" message={TOO_MANY_REQUESTS} />, 429, { "retry-after": "60" });
}

// For the whole app: a sub-app's notFound handler does not apply once it is mounted.
export function notFoundPage(c: Context) {
  return c.html(<MessagePage title="Page not found" message={`Rulark has no page at ${c.req.path}.`} />, 404);
}

// The Approve form carries the content the PO reviewed (see approveRule).
const reviewedShape = z.object({ sentence: z.string(), examples: z.array(z.string()), reason: z.string().nullable() });

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isApproveResult(value: string | undefined): value is ApproveResult {
  return value === "approved" || value === "nothing-to-approve" || value === "pending-changed";
}
