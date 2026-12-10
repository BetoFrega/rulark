import { type Context, Hono } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { approvedHistory, approveRule, getRule, InvalidRule, listRules, NothingToApprove, RuleNotFound } from "../core/rules";
import type { Db } from "../db/client";
import { describeError, type Log } from "../log";
import { type ApproveResult, MessagePage, RuleListPage, RulePage } from "./pages";

// Slice 1 has one local user and no login, so every approval is recorded under this name.
export const LOCAL_APPROVER = "local user";

export function createWebApp({ db, log }: { db: Db; log: Log }): Hono {
  const web = new Hono();
  // A page on another site must not be able to submit the Approve form to this server.
  web.use(csrf());

  web.get("/", async (c) => c.html(<RuleListPage rules={await listRules(db)} />));

  web.get("/rules/:id", async (c) => {
    const result = c.req.query("result");
    const id = c.req.param("id");
    const [rule, history] = await Promise.all([getRule(db, id), approvedHistory(db, id)]);
    return c.html(<RulePage rule={rule} history={history} result={isApproveResult(result) ? result : undefined} />);
  });

  web.post("/rules/:id/approve", async (c) => {
    let ruleId: string;
    let result: ApproveResult = "approved";
    try {
      ruleId = (await approveRule(db, c.req.param("id"), LOCAL_APPROVER)).id;
    } catch (error) {
      if (!(error instanceof NothingToApprove)) throw error;
      ruleId = error.ruleId;
      result = "nothing-to-approve";
    }
    return c.redirect(`/rules/${ruleId}?result=${result}`, 303);
  });

  web.onError((error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof RuleNotFound || error instanceof InvalidRule) {
      return c.html(<MessagePage title="Rule not found" message={`There is no Rule with the id ${c.req.param("id")}.`} />, 404);
    }
    log("web.request_failed", { method: c.req.method, path: c.req.path, ruleId: c.req.param("id"), error: describeError(error) });
    return c.html(<MessagePage title="Something went wrong" message="The server could not complete this request, and its log has the details. Try again." />, 500);
  });

  return web;
}

// For the whole app: a sub-app's notFound handler does not apply once it is mounted.
export function notFoundPage(c: Context) {
  return c.html(<MessagePage title="Page not found" message={`Rulark has no page at ${c.req.path}.`} />, 404);
}

function isApproveResult(value: string | undefined): value is ApproveResult {
  return value === "approved" || value === "nothing-to-approve";
}
