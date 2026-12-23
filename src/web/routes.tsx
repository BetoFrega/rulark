import { type Context, type ErrorHandler, Hono } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import {
  answerQuestion,
  approveRule,
  askQuestion,
  getRuleWithHistory,
  InvalidRule,
  listFullRules,
  MalformedRuleId,
  moveRule,
  NothingToApprove,
  PendingChanged,
  type ReviewedVersion,
  type Rule,
  RuleNotFound,
  withdrawPending,
} from "../core/rules";
import type { Db } from "../db/client";
import { describeError, type Log } from "../log";
import { type ActionResult, actionResults, type FormAction, MessagePage, RuleListPage, RulePage } from "./pages";

// The Node entries have no login, so everything done there is recorded under this name (ADR 0002, ticket 03).
export const LOCAL_LOGIN = "local user";

// login: who signs what this request does, set by app.ts for every request that reaches the web app.
export type WebEnv = { Variables: { login: string } };

// Matches no version, so a form that does not say what was reviewed withdraws nothing.
const NOTHING_REVIEWED: ReviewedVersion = { sentence: "", examples: [], reason: null, changeReason: null };

type FormInput = { by: string; text: string; target: number; reviewed: ReviewedVersion | undefined };

// The forms that ask for a text: the reason, the question or the answer. target is the version questioned or the
// question answered, and reviewed the pending version the page showed.
const formActions: Record<FormAction, (db: Db, id: string, input: FormInput) => Promise<Rule>> = {
  withdraw: (db, id, { by, text, reviewed }) => withdrawPending(db, id, { by, reason: text, reviewed: reviewed ?? NOTHING_REVIEWED }),
  question: (db, id, { by, text, target }) => askQuestion(db, id, { version: target, by, reason: text }),
  answer: (db, id, { by, text, target }) => answerQuestion(db, id, { question: target, by, answer: text }),
  archive: (db, id, { by, text }) => moveRule(db, id, "archive", { by, reason: text }),
  unarchive: (db, id, { by, text }) => moveRule(db, id, "unarchive", { by, reason: text }),
  put_in_icebox: (db, id, { by, text }) => moveRule(db, id, "put_in_icebox", { by, reason: text }),
  take_out_of_icebox: (db, id, { by, text }) => moveRule(db, id, "take_out_of_icebox", { by, reason: text }),
};

export function createWebApp({ db, log }: { db: Db; log: Log }): Hono<WebEnv> {
  const web = new Hono<WebEnv>();
  // A page on another site must not be able to submit these forms to this server.
  web.use(csrf());

  web.get("/", async (c) => {
    const { result: outcome, rule: ruleId } = c.req.query();
    const rules = await listFullRules(db);
    return c.html(<RuleListPage rules={rules} result={ruleId && isActionResult(outcome) ? { ruleId, outcome } : undefined} />);
  });

  web.get("/rules/:id", async (c) => {
    const result = c.req.query("result");
    const { rule, history } = await getRuleWithHistory(db, c.req.param("id"));
    return c.html(<RulePage rule={rule} history={history} result={isActionResult(result) ? result : undefined} />);
  });

  web.post("/rules/:id/approve", async (c) => {
    const form = await c.req.parseBody();
    // A form that does not say what was reviewed approves nothing; the page then shows the change to review.
    const reviewed = readReviewed(form.reviewed);
    let ruleId: string;
    let result: ActionResult = "approved";
    try {
      ruleId = (await approveRule(db, c.req.param("id"), { by: c.get("login"), reviewed })).id;
    } catch (error) {
      if (error instanceof NothingToApprove) result = "nothing-to-approve";
      else if (error instanceof PendingChanged) result = "pending-changed";
      else throw error;
      ruleId = error.ruleId;
    }
    return backToPage(c, form.from, ruleId, result);
  });

  for (const [action, run] of Object.entries(formActions) as [FormAction, (typeof formActions)[FormAction]][]) {
    web.post(`/rules/:id/${action}`, async (c) => {
      const form = await c.req.parseBody();
      const text = typeof form.text === "string" ? form.text : "";
      try {
        const rule = await run(db, c.req.param("id"), { by: c.get("login"), text, target: Number(form.target), reviewed: readReviewed(form.reviewed) });
        return backToPage(c, form.from, rule.id, action);
      } catch (error) {
        if (error instanceof PendingChanged) return backToPage(c, form.from, error.ruleId, "pending-changed");
        throw error;
      }
    });
  }

  web.onError(errorPage(log));

  return web;
}

// To the page the form was on, which then shows the outcome.
function backToPage(c: Context, from: unknown, ruleId: string, result: ActionResult) {
  return c.redirect(from === "list" ? `/?result=${result}&rule=${ruleId}` : `/rules/${ruleId}?result=${result}`, 303);
}

// For every web page, the sign-in pages included: a sub-app's onError applies only to its own routes.
export function errorPage(log: Log): ErrorHandler {
  return (error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof RuleNotFound || error instanceof MalformedRuleId) {
      return c.html(<MessagePage title="Rule not found" message={`There is no Rule with the id ${c.req.param("id")}.`} />, 404);
    }
    if (error instanceof InvalidRule) {
      return c.html(<MessagePage title="Nothing was changed" message={error.message} ruleId={c.req.param("id")} />, 422);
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

// The Approve and Withdraw forms carry the content the person reviewed (see approveRule).
const reviewedShape = z.object({ sentence: z.string(), examples: z.array(z.string()), reason: z.string().nullable(), changeReason: z.string().nullable() });

function readReviewed(field: unknown): ReviewedVersion | undefined {
  return reviewedShape.safeParse(typeof field === "string" ? safeJson(field) : undefined).data;
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

function isActionResult(value: string | undefined): value is ActionResult {
  return (actionResults as readonly (string | undefined)[]).includes(value);
}
