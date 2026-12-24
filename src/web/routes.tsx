import { type Context, type ErrorHandler, Hono } from "hono";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import {
  answerQuestion,
  approveRule,
  archiveRules,
  askQuestion,
  historyOf,
  InvalidRule,
  listRuleRecords,
  MalformedRuleId,
  moveRule,
  normalizeRuleId,
  NothingToApprove,
  PendingChanged,
  prefixOf,
  type ReviewedVersion,
  type Rule,
  RuleNotFound,
  type Tx,
  withdrawPending,
} from "../core/rules";
import { changeProduct, connectRepository, countRules, disconnectRepository, InvalidProduct, listProducts, type Product, productLabel, registerProduct } from "../core/products";
import { NoSpace, type Person, type Reach } from "../core/spaces";
import { describeError, type Log } from "../log";
import { MessagePage } from "./layout";
import { NoSpacePage } from "./sign-in-pages";
import { ProductsPage, type RefusedProduct, type RefusedRepository } from "./product-pages";
import { type Filter, firstListed, matches, nextWaiting, readFilter, rulePath } from "./rule-index";
import { type ActionResult, actionResults, archivedText, type FormAction, type Notice, outcomeText, RulesPage, type Selection } from "./rule-pages";

// The Node entries have no login, so everything done there is recorded under this name (ADR 0002, ticket 03).
export const LOCAL_PERSON: Person = { login: "local user", userId: null };

// person: who this request speaks for and signs as, set by app.ts for every request that reaches the web app.
// reach: the spaces of that person.
// ruleIds: the Rules a request acts on when its path does not name one, for the log.
export type WebEnv = { Variables: { person: Person; reach: Reach; ruleIds?: string } };

// Matches no version, so a form that does not say what was reviewed withdraws nothing.
const NOTHING_REVIEWED: ReviewedVersion = { sentence: "", examples: [], reason: null, changeReason: null };

type FormInput = { by: string; text: string; target: number; reviewed: ReviewedVersion | undefined };

// The forms that ask for a text: the reason, the question or the answer. target is the version questioned or the
// question answered, and reviewed the pending version the page showed.
const formActions: Record<FormAction, (tx: Tx, id: string, input: FormInput) => Promise<Rule>> = {
  withdraw: (tx, id, { by, text, reviewed }) => withdrawPending(tx, id, { by, reason: text, reviewed: reviewed ?? NOTHING_REVIEWED }),
  question: (tx, id, { by, text, target }) => askQuestion(tx, id, { version: target, by, reason: text }),
  answer: (tx, id, { by, text, target }) => answerQuestion(tx, id, { question: target, by, answer: text }),
  archive: (tx, id, { by, text }) => moveRule(tx, id, "archive", { by, reason: text }),
  unarchive: (tx, id, { by, text }) => moveRule(tx, id, "unarchive", { by, reason: text }),
  put_in_icebox: (tx, id, { by, text }) => moveRule(tx, id, "put_in_icebox", { by, reason: text }),
  take_out_of_icebox: (tx, id, { by, text }) => moveRule(tx, id, "take_out_of_icebox", { by, reason: text }),
};

// reachOf: the web app gets no other way to the data, so no route can forget the space.
export function createWebApp({ reachOf, log, canSignOut }: { reachOf: (person: Person) => Reach; log: Log; canSignOut: boolean }): Hono<WebEnv> {
  const web = new Hono<WebEnv>();
  // A page on another site must not be able to submit these forms to this server.
  web.use(csrf());
  web.use(async (c, next) => {
    c.set("reach", reachOf(c.get("person")));
    await next();
  });

  // The space that has the Rule.
  const atRule = (c: Context<WebEnv>, id: string | undefined) => c.get("reach").at(id === undefined ? undefined : prefixOf(id));

  // The list of Rules with one of them open: the Rule named, or else the first one listed.
  async function showRules(
    c: Context<WebEnv>,
    filter: Filter,
    { id, notice, selection }: { id?: string; notice?: { result: ActionResult; about: string } | { archived: string[] } | Notice; selection?: Selection } = {},
  ) {
    const { records, products } = await atRule(c, id)(async (tx) => ({ records: await listRuleRecords(tx), products: await listProducts(tx) }));
    const rules = records.map((r) => r.rule);
    const ruleId = id === undefined ? firstListed(rules.filter((r) => matches(r, filter)))?.id : normalizeRuleId(id);
    const open = records.find((r) => r.rule.id === ruleId);
    if (!open && id !== undefined) throw new RuleNotFound(id);
    return (
      <RulesPage
        rules={rules}
        products={products}
        open={open && { ...open, history: historyOf(open) }}
        reading={id !== undefined}
        filter={filter}
        viewer={{ login: c.get("person").login, canSignOut }}
        selection={selection}
        notice={notice && ("result" in notice ? outcome(notice.result, notice.about) : "archived" in notice ? archivedNotice(notice.archived) : notice)}
        mcpUrl={`${new URL(c.req.url).origin}/mcp`}
      />
    );

    function archivedNotice(ids: string[]): Notice | undefined {
      const text = archivedText(rules, ids);
      return text ? { text } : undefined;
    }

    function outcome(result: ActionResult, about: string): Notice | undefined {
      const record = records.find((r) => r.rule.id === about);
      const text = record && outcomeText(record, result);
      return text ? { text, refused: result === "pending-changed" || undefined, about: about === ruleId ? undefined : about } : undefined;
    }
  }

  web.get("/", async (c) => c.html(await showRules(c, readFilter(c.req.query()))));

  web.get("/rules/:id", async (c) => {
    const id = c.req.param("id");
    const { result, about, archived } = c.req.query();
    if (archived) return c.html(await showRules(c, readFilter(c.req.query()), { id, notice: { archived: archived.split(",") } }));
    return c.html(await showRules(c, readFilter(c.req.query()), { id, notice: isActionResult(result) ? { result, about: about ?? normalizeRuleId(id) } : undefined }));
  });

  web.post("/rules/:id/approve", async (c) => {
    const form = await c.req.parseBody();
    const filter = readFilter(form);
    try {
      // A form that does not say what was reviewed approves nothing; the page then shows the change to review.
      const inSpace = atRule(c, c.req.param("id"));
      const { id } = await inSpace((tx) => approveRule(tx, c.req.param("id"), { by: c.get("person").login, reviewed: readReviewed(form.reviewed) }));
      const next = nextWaiting((await inSpace(listRuleRecords)).map((r) => r.rule).filter((r) => r.id === id || matches(r, filter)), id);
      return c.redirect(next ? rulePath(next.id, filter, { result: "approved", about: id }) : rulePath(id, filter, { result: "approved" }), 303);
    } catch (error) {
      if (error instanceof NothingToApprove) return c.redirect(rulePath(error.ruleId, filter, { result: "nothing-to-approve" }), 303);
      if (error instanceof PendingChanged) return c.redirect(rulePath(error.ruleId, filter, { result: "pending-changed" }), 303);
      if (isRefusal(error)) return c.html(await showRules(c, filter, { id: c.req.param("id"), notice: { refused: true, text: refusalText(error) } }), 422);
      throw error;
    }
  });

  web.post("/archive", async (c) => {
    const form = await c.req.parseBody({ all: true });
    const filter = readFilter(form);
    const ids = [form.id ?? []].flat().filter((id) => typeof id === "string");
    const text = typeof form.text === "string" ? form.text : "";
    c.set("ruleIds", ids.join(", "));
    try {
      const archived = await atRule(c, ids[0])((tx) => archiveRules(tx, ids, { by: c.get("person").login, reason: text }));
      return c.redirect(rulePath(archived[0]!, filter, { archived: archived.join(",") }), 303);
    } catch (error) {
      if (isRefusal(error)) return c.html(await showRules(c, filter, { selection: { ids, text, refused: refusalText(error) } }), 422);
      throw error;
    }
  });

  for (const [action, run] of Object.entries(formActions) as [FormAction, (typeof formActions)[FormAction]][]) {
    web.post(`/rules/:id/${action}`, async (c) => {
      const form = await c.req.parseBody();
      const filter = readFilter(form);
      const id = c.req.param("id");
      const text = typeof form.text === "string" ? form.text : "";
      const target = Number(form.target);
      try {
        const rule = await atRule(c, id)((tx) => run(tx, id, { by: c.get("person").login, text, target, reviewed: readReviewed(form.reviewed) }));
        return c.redirect(rulePath(rule.id, filter, { result: action }), 303);
      } catch (error) {
        const refused = { action, target, text };
        if (error instanceof PendingChanged) {
          return c.html(await showRules(c, filter, { id, notice: { refused, text: `Nothing was withdrawn: ${error.ruleId} changed after you opened it. Read it again below, then decide.` } }), 409);
        }
        if (isRefusal(error)) return c.html(await showRules(c, filter, { id, notice: { refused, text: refusalText(error) } }), 422);
        throw error;
      }
    });
  }

  async function showProducts(c: Context<WebEnv>, { saved, repository, ...refusals }: { saved?: string; repository?: string; refused?: RefusedProduct; refusedRepository?: RefusedRepository } = {}) {
    const { rules, listed } = await c.get("reach").own(async (tx) => ({ rules: await countRules(tx), listed: await listProducts(tx) }));
    const products = listed.map((p) => ({ ...p, rules: rules.get(p.prefix) ?? 0 }));
    // The address reports what was saved, so it is said only of a product that exists.
    const product = products.find((p) => p.prefix === saved);
    const connection = products.find((p) => p.prefix === repository);
    const message = product
      ? `${product.name} is saved, with the prefix ${product.prefix}.`
      : connection && (connection.repository ? `${connection.repository.name} is connected to ${productLabel(connection, products)}.` : `${productLabel(connection, products)} has no repository now.`);
    return <ProductsPage products={products} saved={message} {...refusals} />;
  }

  web.get("/products", async (c) => c.html(await showProducts(c, { saved: c.req.query("saved"), repository: c.req.query("repository") })));

  // Registers a product, or changes the one the address names. A form without the prefix keeps it.
  web.post("/products/:product?", async (c) => {
    const product = c.req.param("product");
    const { name, prefix } = await c.req.parseBody();
    const typed = { name: typeof name === "string" ? name : "", prefix: typeof prefix === "string" ? prefix : "" };
    try {
      const saved: Product = await c.get("reach").at(product)((tx) =>
        product === undefined ? registerProduct(tx, typed) : changeProduct(tx, product, { name: typed.name, prefix: prefix === undefined ? undefined : typed.prefix }),
      );
      return c.redirect(`/products?${new URLSearchParams({ saved: saved.prefix })}`, 303);
    } catch (error) {
      if (error instanceof InvalidProduct && (error.field === "name" || error.field === "prefix")) return c.html(await showProducts(c, { refused: { product, typed, field: error.field, text: error.message } }), 422);
      if (error instanceof InvalidProduct) return c.html(<MessagePage title="Product not found" message={error.message} />, 404);
      throw error;
    }
  });

  web.post("/products/:product/repository", async (c) => {
    const { repository } = await c.req.parseBody();
    const typed = typeof repository === "string" ? repository : "";
    const product = c.req.param("product");
    try {
      const { prefix } = await c.get("reach").at(product)((tx) => connectRepository(tx, product, { repository: typed, by: c.get("person").login }));
      return c.redirect(`/products?${new URLSearchParams({ repository: prefix })}`, 303);
    } catch (error) {
      if (error instanceof InvalidProduct && error.field === "repository") return c.html(await showProducts(c, { refusedRepository: { product: product.toUpperCase(), typed, text: error.message } }), 422);
      if (error instanceof InvalidProduct) return c.html(<MessagePage title="Product not found" message={error.message} />, 404);
      throw error;
    }
  });

  web.post("/products/:product/repository/disconnect", async (c) => {
    try {
      const { prefix } = await c.get("reach").at(c.req.param("product"))((tx) => disconnectRepository(tx, c.req.param("product")));
      return c.redirect(`/products?${new URLSearchParams({ repository: prefix })}`, 303);
    } catch (error) {
      if (error instanceof InvalidProduct) return c.html(<MessagePage title="Product not found" message={error.message} />, 404);
      throw error;
    }
  });

  const otherErrors = errorPage(log);
  web.onError((error, c) => (error instanceof NoSpace ? c.html(<NoSpacePage login={c.get("person").login} message={error.message} />, 403) : otherErrors(error, c)));

  return web;
}

// The Rule exists, and does not allow this action as it is now or with this text.
function isRefusal(error: unknown): error is InvalidRule {
  return error instanceof InvalidRule && !(error instanceof MalformedRuleId);
}

function refusalText({ message }: InvalidRule): string {
  return `Nothing was changed: ${message}${/[.!?]$/.test(message) ? "" : "."}`;
}

// For every web page, the sign-in pages included: a sub-app's onError applies only to its own routes.
export function errorPage(log: Log): ErrorHandler {
  return (error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof RuleNotFound || error instanceof MalformedRuleId) {
      return c.html(<MessagePage title="Rule not found" message={`There is no Rule with the id ${c.req.param("id")}.`} />, 404);
    }
    const ruleId = c.req.param("id");
    log("web.request_failed", { method: c.req.method, path: c.req.path, ruleId: ruleId ?? c.get("ruleIds"), error: describeError(error) });
    const message =
      c.req.method === "GET"
        ? "The server could not show this page, and its log has the details. Try again."
        : "The server could not complete this request, and its log has the details. It may have saved what you sent, so check before you send it again.";
    return c.html(<MessagePage title="Something went wrong" message={message} ruleId={ruleId} />, 500);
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
