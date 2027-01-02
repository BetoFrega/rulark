import { withdrawalLimits } from "../db/space-schema";
import { type Preferences, type PreferenceStore, readPreferences } from "../core/preferences";
import { type Context, type ErrorHandler, Hono } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { csrf } from "hono/csrf";
import { HTTPException } from "hono/http-exception";
import { z } from "zod";
import { historyOf, InvalidRule, MalformedRuleId, MarkedForRefinement, normalizeRuleId, NothingToApprove, OutdatedPage, PendingChanged, prefixOf, priorities, QuestionAsked, type ReviewedVersion, type Rule, RuleNotFound } from "../core/rules";
import type { LinkKind } from "../core/deletion";
import { SpaceFrozen } from "../core/frozen";
import { InvalidInvite, SpaceFull } from "../core/invites";
import { InvalidMember } from "../core/members";
import { NoSpace, SpaceBlocked } from "../core/no-space";
import { InvalidProduct, type Product, productLabel } from "../core/products";
import { MissingRole, type Role, roles } from "../core/roles";
import { rolesInOf } from "../core/access";
import type { Call, Calls } from "../core/space-actions";
import { InvalidSpaceName } from "../core/space-name";
import type { MemberList, Person, Reach } from "../core/reach";
import { describeEmailError, describeError, type Log } from "../log";
import { type Email, inviteEmail, type SendEmail } from "./invite-email";
import { prefixAsked, readSpace, SPACE_COOKIE } from "./first-ask";
import { JoinPage } from "./join-pages";
import { MessagePage, OutcomePage, RefusalPage } from "./layout";
import { confirmDeletionEmail, scheduledDeletionEmail } from "./deletion-email";
import { ConfirmDeletionPage } from "./deletion-pages";
import { MembersPage, type MembersNotice, type MembersPageProps, type RefusedMembersForm } from "./member-page";
import { download } from "./download";
import { NoSpacePage } from "./sign-in-pages";
import { NewSpacePage } from "./space-pages";
import { NewProductPage, ProductPage, type ProductPageProps, SpacePage, withdrawalText } from "./product-pages";
import { PreferencesPage } from "./preferences-page";
import { type Filter, filterInQuery, firstListed, isFiltering, matches, nextWaiting, oneProduct, readFilter, rulePath } from "./rule-index";
import { type ActionResult, actionResults, archivedText, type FormAction, type Notice, outcomeText, RulesPage, type Selection } from "./rule-pages";
import { settingsPath, type SettingsNotice } from "./settings-layout";

// The local entries have no login, so everything done there is recorded under this name (ADR 0002, ticket 03).
export const LOCAL_PERSON: Person = { login: "local user", userId: null };

// person: who this request speaks for and signs as, set by app.ts for every request that reaches the web app.
// reach: the spaces of that person.
// ruleIds: the Rules a request acts on when its path does not name one, for the log.
export type WebEnv = { Variables: { person: Person; reach: Reach; ruleIds?: string; blocked?: boolean } };

// Holds the token of the invite link that the person opened, so that it stays out of the addresses that sign-in stores and logs keep.
export const INVITE_COOKIE = "rulark_invite";

// The same for the link that confirms the deletion of a space.
export const DELETION_COOKIE = "rulark_deletion";

// Matches no version, so a form that does not say what was reviewed withdraws nothing.
const NOTHING_REVIEWED: ReviewedVersion = { sentence: "", examples: [], reason: null, changeReason: null, approvalWithdrawals: [] };

type FormInput = { text: string; target: number; reviewed: ReviewedVersion | undefined; seen: string; textSeen: string };

// The forms that ask for a text: the reason, the question or the answer. target is the version questioned or the
// question answered, reviewed the pending version the page showed, seen what it said about the approval, and textSeen what it
// showed of the text (questionSeen, archiveSeen).
const formActions: Record<FormAction, (space: Calls, id: string, input: FormInput) => Call<Rule>> = {
  lower_impact: (space, id, { text, target, textSeen }) => space.lowerImpact(id, { version: target, because: text, seen: textSeen }),
  withdraw: (space, id, { text, reviewed }) => space.withdrawPending(id, { reason: text, reviewed: reviewed ?? NOTHING_REVIEWED }),
  withdraw_approval: (space, id, { text, target, seen }) => space.withdrawApproval(id, { version: target, reason: text, seen }),
  question: (space, id, { text, target, textSeen }) => space.askQuestion(id, { version: target, reason: text, seen: textSeen }),
  answer: (space, id, { text, target }) => space.answerQuestion(id, { question: target, answer: text }),
  archive: (space, id, { text, textSeen }) => space.moveRule(id, "archive", text, [textSeen]),
  unarchive: (space, id, { text }) => space.moveRule(id, "unarchive", text),
  put_in_icebox: (space, id, { text }) => space.moveRule(id, "put_in_icebox", text),
  take_out_of_icebox: (space, id, { text }) => space.moveRule(id, "take_out_of_icebox", text),
};

// The product of the last Rule the person had open in this browser.
const LAST_PRODUCT = "last_product";
const PREFERENCES_COOKIE = "preferences";

// reachOf: the web app gets no other way to the data, so no route can forget the space.
export function createWebApp({ reachOf, log, canSignOut, withGitHub = true, preferences: store, sendEmail }: { reachOf: (person: Person, preferred?: number) => Reach; log: Log; canSignOut: boolean; withGitHub?: boolean; preferences?: PreferenceStore; sendEmail?: SendEmail }): Hono<WebEnv> {
  const web = new Hono<WebEnv>();
  // A page on another site must not be able to submit these forms to this server.
  web.use(csrf());
  web.use(async (c, next) => {
    c.set("reach", reachOf(c.get("person"), readSpace(getCookie(c, SPACE_COOKIE))));
    await next();
  });

  // Without sign-in there is no account, so the choices stay in a cookie of the browser.
  const preferencesOf = async (c: Context<WebEnv>): Promise<Preferences> => {
    const { userId } = c.get("person");
    if (store && userId !== null) return store.read(userId);
    return readPreferences(Object.fromEntries(new URLSearchParams(getCookie(c, PREFERENCES_COOKIE))));
  };
  const savePreferences = async (c: Context<WebEnv>, chosen: Preferences) => {
    const { userId } = c.get("person");
    if (store && userId !== null) return store.save(userId, chosen);
    const value = new URLSearchParams({ ...(await preferencesOf(c)), ...chosen }).toString();
    setCookie(c, PREFERENCES_COOKIE, value, { path: "/", httpOnly: true, sameSite: "Lax", secure: new URL(c.req.url).protocol === "https:", maxAge: 60 * 60 * 24 * 365 });
  };

  const viewer = async (c: Context<WebEnv>) => {
    const [spaces, preferences] = await Promise.all([c.get("reach").spaces.list(), preferencesOf(c)]);
    return { login: c.get("person").login, canSignOut, spaces, preferences };
  };

  web.get("/preferences", async (c) => c.html(<PreferencesPage preferences={await preferencesOf(c)} saved={c.req.query("saved") !== undefined} />));
  web.post("/preferences", async (c) => {
    const chosen = readPreferences(await c.req.parseBody());
    if (Object.keys(chosen).length === 0) return c.redirect("/preferences", 303);
    await savePreferences(c, chosen);
    return c.redirect("/preferences?saved", 303);
  });
  // Sent by the page's script when the person chooses a way on a Rule's page.
  web.post("/preferences/last-change-view", async (c) => {
    const { lastChangeView } = readPreferences(await c.req.parseBody());
    if (!lastChangeView) return c.body(null, 400);
    await savePreferences(c, { lastChangeView });
    return c.body(null, 204);
  });

  // The space that has the Rule.
  const atRule = (c: Context<WebEnv>, id: string | undefined) => c.get("reach").at(id === undefined ? undefined : prefixOf(id));

  // The list of Rules with one of them open: the Rule named, or else the first one listed. At its own address none is open
  // (RULARK-214), and the list shows the product last opened (RULARK-217).
  async function showRules(
    c: Context<WebEnv>,
    filter: Filter,
    { id, notice, selection }: { id?: string; notice?: { result: ActionResult; about: string } | { archived: string[] } | { created: number } | { switched: number } | Notice; selection?: Selection } = {},
  ) {
    const home = id === undefined && !selection && !isFiltering(filter) && !filter.everyProduct;
    const last = home ? getCookie(c, LAST_PRODUCT) : undefined;
    const { records, products, roles, space } = await c.get("reach").at(prefixAsked(id, filter))((s) => s.overview());
    const { id: spaceId, name, deletesAt } = space;
    const rolesIn = deletesAt ? () => new Set<Role>() : rolesInOf(roles);
    const { login, canSignOut, spaces, preferences } = await viewer(c);
    rememberSpace(c, spaceId);
    const rules = records.map((r) => r.rule);
    const named = id === undefined ? undefined : normalizeRuleId(id);
    const shown = oneProduct(rules, filter, rules.find((r) => (home ? r.product.prefix === last : r.id === named)));
    const ruleId = named ?? (home ? undefined : firstListed(rules.filter((r) => matches(r, shown)))?.id);
    const open = records.find((r) => r.rule.id === ruleId);
    if (!open && id !== undefined) throw new RuleNotFound(id);
    // An address that names a product opens its first Rule, which counts as opened.
    if (open && (id !== undefined || filter.product)) setCookie(c, LAST_PRODUCT, open.rule.product.prefix, { path: "/", httpOnly: true, secure: new URL(c.req.url).protocol === "https:", sameSite: "Lax", maxAge: 60 * 60 * 24 * 365 });
    return (
      <RulesPage
        rules={rules}
        products={products}
        open={open && { ...open, history: historyOf(open) }}
        reading={id !== undefined}
        home={home}
        filter={shown}
        viewer={{ login, canSignOut, spaces, preferences, rolesIn, spaceId, deletesAt }}
        selection={selection}
        notice={notice && ("result" in notice ? outcome(notice.result, notice.about) : "archived" in notice ? archivedNotice(notice.archived) : "created" in notice ? ofShown(notice.created, `${name} is created. You are its only member, with every role.`) : "switched" in notice ? ofShown(notice.switched, `You are in ${name} now.`) : notice)}
        mcpUrl={`${new URL(c.req.url).origin}/mcp`}
      />
    );

    // The address names a space, which another tab may have left for a different one since.
    function ofShown(id: number, text: string): Notice | undefined {
      return id === spaceId ? { text, space: true } : undefined;
    }

    function archivedNotice(ids: string[]): Notice | undefined {
      const text = archivedText(rules, ids);
      return text ? { text } : undefined;
    }

    function outcome(result: ActionResult, about: string): Notice | undefined {
      const record = records.find((r) => r.rule.id === about);
      const text = record && outcomeText(record, result);
      return text ? { text, refused: result === "pending-changed" || result === "nothing-to-approve" || result === "question-asked" || result === "marked" || undefined, about: about === ruleId ? undefined : about } : undefined;
    }
  }

  web.get("/", async (c) => {
    const { created, switched } = c.req.query();
    const notice = created !== undefined ? { created: readSpace(created) } : switched !== undefined ? { switched: readSpace(switched) } : undefined;
    return c.html(await showRules(c, filterInQuery(new URL(c.req.url).searchParams), { notice }));
  });

  web.get("/rules/:id", async (c) => {
    const id = c.req.param("id");
    const { result, about, archived } = c.req.query();
    if (archived) return c.html(await showRules(c, filterInQuery(new URL(c.req.url).searchParams), { id, notice: { archived: archived.split(",") } }));
    return c.html(await showRules(c, filterInQuery(new URL(c.req.url).searchParams), { id, notice: isActionResult(result) ? { result, about: about ?? normalizeRuleId(id) } : undefined }));
  });

  web.post("/rules/:id/approve", async (c) => {
    const form = await c.req.parseBody();
    const filter = readFilter(form);
    try {
      // A form that does not say what was reviewed approves nothing; the page then shows the change to review.
      const inSpace = atRule(c, c.req.param("id"));
      const { id } = await inSpace((space) => space.approveRule(c.req.param("id"), readReviewed(form.reviewed)));
      const waiting = await inSpace((space) => space.listApprovable(id));
      const next = (await preferencesOf(c)).afterApproval === "stay" ? undefined : nextWaiting(waiting, id, filter, true);
      return c.redirect(next ? rulePath(next.id, filter, { result: "approved", about: id }) : rulePath(id, filter, { result: "approved" }), 303);
    } catch (error) {
      if (error instanceof NothingToApprove) return c.redirect(rulePath(error.ruleId, filter, { result: "nothing-to-approve" }), 303);
      if (error instanceof PendingChanged) return c.redirect(rulePath(error.ruleId, filter, { result: "pending-changed" }), 303);
      if (error instanceof QuestionAsked) return c.redirect(rulePath(error.ruleId, filter, { result: "question-asked" }), 303);
      if (error instanceof MarkedForRefinement) return c.redirect(rulePath(error.ruleId, filter, { result: "marked" }), 303);
      if (isRefusal(error)) return c.html(await showRules(c, filter, { id: c.req.param("id"), notice: { refused: true, text: refusalText(error) } }), refusalStatus(error));
      throw error;
    }
  });

  web.post("/rules/:id/priority", async (c) => {
    const form = await c.req.parseBody();
    const filter = readFilter(form);
    const id = c.req.param("id");
    try {
      const priority = priorities.find((p) => p === form.priority);
      if (!priority) throw new InvalidRule("Choose High, Normal or Low.");
      const rule = await atRule(c, id)((space) => space.setPriority(id, priority));
      return c.redirect(rulePath(rule.id, filter, { result: "priority" }), 303);
    } catch (error) {
      if (isRefusal(error)) return c.html(await showRules(c, filter, { id, notice: { refused: true, text: refusalText(error) } }), refusalStatus(error));
      throw error;
    }
  });

  web.post("/rules/:id/raise-impact", async (c) => {
    const form = await c.req.parseBody();
    const filter = readFilter(form);
    const id = c.req.param("id");
    try {
      const rule = await atRule(c, id)((space) => space.raiseImpact(id, { version: Number(form.target), seen: typeof form.textSeen === "string" ? form.textSeen : "" }));
      return c.redirect(rulePath(rule.id, filter, { result: "impact" }), 303);
    } catch (error) {
      if (isRefusal(error)) return c.html(await showRules(c, filter, { id, notice: { refused: true, text: refusalText(error) } }), refusalStatus(error));
      throw error;
    }
  });

  web.post("/rules/:id/refinement", async (c) => {
    const form = await c.req.parseBody();
    const filter = readFilter(form);
    const id = c.req.param("id");
    try {
      if (form.marked !== "yes" && form.marked !== "no") throw new InvalidRule("Say whether to mark the Rule or remove the mark.");
      const rule = await atRule(c, id)((space) => space.setRefinement(id, form.marked === "yes"));
      return c.redirect(rulePath(rule.id, filter, { result: "refinement" }), 303);
    } catch (error) {
      if (isRefusal(error)) return c.html(await showRules(c, filter, { id, notice: { refused: true, text: refusalText(error) } }), refusalStatus(error));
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
      const archived = await atRule(c, ids[0])((space) => space.archiveRules(ids, text, [form.textSeen ?? []].flat().filter((s) => typeof s === "string")));
      return c.redirect(rulePath(archived[0]!, filter, { archived: archived.join(",") }), 303);
    } catch (error) {
      if (isRefusal(error)) return c.html(await showRules(c, filter, { selection: { ids, text, refused: refusalText(error), changed: error instanceof OutdatedPage ? error.ruleIds : [] } }), refusalStatus(error));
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
        const rule = await atRule(c, id)((space) => run(space, id, { text, target, reviewed: readReviewed(form.reviewed), seen: typeof form.seen === "string" ? form.seen : "", textSeen: typeof form.textSeen === "string" ? form.textSeen : "" }));
        return c.redirect(rulePath(rule.id, filter, { result: action }), 303);
      } catch (error) {
        const refused = { action, target, text };
        if (error instanceof PendingChanged) {
          return c.html(await showRules(c, filter, { id, notice: { refused, text: `Nothing was withdrawn: ${error.ruleId} changed after you opened it. Read it again below, then decide.` } }), 409);
        }
        if (isRefusal(error)) return c.html(await showRules(c, filter, { id, notice: { refused, text: refusalText(error) } }), refusalStatus(error));
        throw error;
      }
    });
  }

  // Their own space when none is named, or when the person is not in the one named.
  async function spaceList(c: Context<WebEnv>, space: number | undefined): Promise<MemberList> {
    const { list } = c.get("reach").members;
    return list(space).catch((error: unknown) => {
      if (error instanceof InvalidMember) return list();
      throw error;
    });
  }

  const spaceInQuery = (c: Context<WebEnv>) => (c.req.query("space") === undefined ? undefined : readSpace(c.req.query("space")));

  type ProductOutcome = Pick<ProductPageProps, "notice" | "refused" | "refusedRepository" | "refusedPeople">;

  // The page of a product, or undefined when the person sees none with this prefix. said: what the page reports, which can
  // depend on what the space has now.
  async function productPage(c: Context<WebEnv>, prefix: string, said: (found: { product: ProductPageProps["product"]; label: string; list: MemberList }) => ProductOutcome) {
    const wanted = prefix.toUpperCase();
    const { space, products, roles } = await c.get("reach").at(wanted)((s) => s.listCountedProducts());
    const product = products.find((p) => p.prefix === wanted);
    if (!product) return undefined;
    const administers = rolesInOf(roles)(wanted).has("administers");
    const list = await c.get("reach").members.list(space.id);
    rememberSpace(c, space.id);
    const outcome = said({ product, label: productLabel(product, products), list });
    return <ProductPage viewer={await viewer(c)} list={list} product={product} administers={administers} origin={new URL(c.req.url).origin} you={c.get("person").userId} {...outcome} />;
  }

  const productNotFound = (c: Context<WebEnv>, message: string) => c.html(<MessagePage title="Product not found" message={message} />, 404);
  const noProduct = (c: Context<WebEnv>, prefix: string) => productNotFound(c, `No product has the prefix ${prefix}.`);

  web.get("/settings", (c) => c.redirect(`/settings/members${new URL(c.req.url).search}`));

  web.get("/settings/space", async (c) => {
    const list = await spaceList(c, spaceInQuery(c));
    return c.html(await spacePage(c, list, { renamed: c.req.query("renamed") !== undefined }));
  });

  web.get("/settings/space/data.json", async (c) => {
    try {
      const asked = spaceInQuery(c);
      const data = await c.get("reach").in(asked)((space) => space.exportSpace(undefined));
      const { space: name } = await c.get("reach").members.list(data.space);
      return download(`rulark-space-${data.space}.json`, { format: "rulark.space/1", ...data, name });
    } catch (error) {
      if (error instanceof InvalidMember) return c.html(<MessagePage title="Nothing was downloaded" message={error.message} />, 422);
      if (isRefusal(error)) return c.html(<MessagePage title="Nothing was downloaded" message={refusalText(error)} />, refusalStatus(error));
      throw error;
    }
  });

  web.get("/settings/new-product", async (c) => {
    const list = await spaceList(c, spaceInQuery(c));
    rememberSpace(c, list.id);
    return c.html(<NewProductPage viewer={await viewer(c)} list={list} />);
  });

  web.get("/settings/products/:product", async (c) => {
    const prefix = c.req.param("product");
    const { saved, repository, restriction, withdrawal, people } = c.req.query();
    const page = await productPage(c, prefix, ({ product, label, list }) => {
      // The address reports what was saved, so it is said only of this product and of a member.
      const member = list.members.find((m) => m.userId === people);
      const text =
        saved === product.prefix
          ? `${product.name} is saved, with the prefix ${product.prefix}.`
          : repository === product.prefix
            ? product.repository
              ? `${product.repository.name} is connected to ${label}.`
              : `${label} has no repository now.`
            : restriction === product.prefix
              ? product.restricted
                ? `${label} is restricted: only the people included in it, and whoever administers the whole space, see it.`
                : `Everyone in the whole space sees ${label}.`
              : withdrawal === product.prefix
                ? withdrawalText(label, product.withdrawUntil)
                : member && `The roles of ${member.login} are saved.`;
      return { notice: text ? { text } : undefined };
    });
    return page ? c.html(page) : noProduct(c, prefix);
  });

  // The pages of products and members from before Settings.
  web.get("/products", async (c) => {
    const { saved, repository, restriction } = c.req.query();
    const listed = await c.get("reach").own((space) => space.listProducts());
    const named = listed.find((p) => p.prefix === (saved ?? repository ?? restriction));
    const product = named ?? listed[0];
    return c.redirect(product ? `${settingsPath.product(product.prefix)}${new URL(c.req.url).search}` : "/settings/new-product");
  });

  web.get("/members", (c) => c.redirect(`/settings/members${new URL(c.req.url).search}`));

  // Registers a product, or changes the one the address names. A form without the prefix keeps it.
  web.post("/products/:product?", async (c) => {
    const product = c.req.param("product")?.toUpperCase();
    const { name, prefix, restricted, space: field } = await c.req.parseBody();
    const typed = { name: typeof name === "string" ? name : "", prefix: typeof prefix === "string" ? prefix : "" };
    const space = field === undefined ? undefined : readSpace(field);
    try {
      const saved: Product =
        product === undefined
          ? await c.get("reach").in(space)((s) => s.registerProduct({ ...typed, restricted: restricted === "yes" }))
          : await c.get("reach").at(product)((s) => s.changeProduct(product, { name: typed.name, prefix: prefix === undefined ? undefined : typed.prefix }));
      return c.redirect(`${settingsPath.product(saved.prefix)}?${new URLSearchParams({ saved: saved.prefix })}`, 303);
    } catch (error) {
      // The person left the space, or was removed from it, while the form that registers was open.
      if (error instanceof InvalidMember) return c.html(<MessagePage title="Nothing was changed" message={error.message} />, 422);
      if (error instanceof InvalidProduct && (error.field === "name" || error.field === "prefix")) {
        const refused = { typed, restricted: restricted === "yes", field: error.field, text: error.message };
        if (product === undefined) return c.html(<NewProductPage viewer={await viewer(c)} list={await spaceList(c, space)} refused={refused} />, 422);
        const page = await productPage(c, product, () => ({ refused }));
        if (page) return c.html(page, 422);
      }
      if (error instanceof InvalidProduct) return productNotFound(c, error.message);
      throw error;
    }
  });

  web.post("/products/:product/restriction", async (c) => {
    const { restricted } = await c.req.parseBody();
    // A form that says neither changes nothing, because opening a product cannot be taken back from who read it meanwhile.
    if (restricted !== "yes" && restricted !== "no") return c.html(<MessagePage title="Nothing was changed" message="The form did not say whether to restrict the product." />, 422);
    try {
      const { prefix } = await c.get("reach").at(c.req.param("product"))((space) => space.restrictProduct(c.req.param("product"), restricted === "yes"));
      return c.redirect(`${settingsPath.product(prefix)}?${new URLSearchParams({ restriction: prefix })}`, 303);
    } catch (error) {
      if (error instanceof InvalidProduct) return productNotFound(c, error.message);
      throw error;
    }
  });

  web.post("/products/:product/withdrawal", async (c) => {
    const form = await c.req.parseBody();
    const until = withdrawalLimits.find((limit) => limit === form.until);
    if (!until) return c.html(<MessagePage title="Nothing was changed" message="The form did not say until when an approval can be withdrawn." />, 422);
    try {
      const { prefix } = await c.get("reach").at(c.req.param("product"))((space) => space.limitWithdrawal(c.req.param("product"), until));
      return c.redirect(`${settingsPath.product(prefix)}?${new URLSearchParams({ withdrawal: prefix })}`, 303);
    } catch (error) {
      if (error instanceof InvalidProduct) return productNotFound(c, error.message);
      throw error;
    }
  });

  web.post("/products/:product/repository", async (c) => {
    const { repository } = await c.req.parseBody();
    const typed = typeof repository === "string" ? repository : "";
    const product = c.req.param("product");
    try {
      const { prefix } = await c.get("reach").at(product)((space) => space.connectRepository(product, typed));
      return c.redirect(`${settingsPath.product(prefix)}?${new URLSearchParams({ repository: prefix })}`, 303);
    } catch (error) {
      if (error instanceof InvalidProduct && error.field === "repository") {
        const page = await productPage(c, product, () => ({ refusedRepository: { typed, text: error.message } }));
        if (page) return c.html(page, 422);
      }
      if (error instanceof InvalidProduct) return productNotFound(c, error.message);
      throw error;
    }
  });

  web.post("/products/:product/repository/disconnect", async (c) => {
    try {
      const { prefix } = await c.get("reach").at(c.req.param("product"))((space) => space.disconnectRepository(c.req.param("product")));
      return c.redirect(`${settingsPath.product(prefix)}?${new URLSearchParams({ repository: prefix })}`, 303);
    } catch (error) {
      if (error instanceof InvalidProduct) return productNotFound(c, error.message);
      throw error;
    }
  });

  // The space a page shows stays chosen, so that the links on it lead to the same one.
  function rememberSpace(c: Context<WebEnv>, space: number) {
    if (c.get("person").userId === null || readSpace(getCookie(c, SPACE_COOKIE)) === space) return;
    setCookie(c, SPACE_COOKIE, String(space), { path: "/", httpOnly: true, sameSite: "Lax", secure: new URL(c.req.url).protocol === "https:", maxAge: 60 * 60 * 24 * 365 });
  }

  web.get("/spaces/new", (c) => c.html(<NewSpacePage />));

  web.post("/spaces", async (c) => {
    const { name } = await c.req.parseBody();
    const typed = typeof name === "string" ? name : "";
    try {
      const space = await c.get("reach").spaces.create(typed);
      rememberSpace(c, space);
      return c.redirect(`/?created=${space}`, 303);
    } catch (error) {
      if (error instanceof InvalidSpaceName) return c.html(<NewSpacePage refused={{ typed, text: error.message }} />, 422);
      if (error instanceof InvalidMember) return c.html(<MessagePage title="No space to create" message={error.message} />, 422);
      throw error;
    }
  });

  web.post("/spaces/:space{[0-9]{1,9}}/switch", async (c) => {
    const space = Number(c.req.param("space"));
    return atMembers(c, space, async () => {
      // Refuses a space that is not theirs.
      await c.get("reach").in(space)((s) => s.whichSpace());
      rememberSpace(c, space);
      return c.redirect(`/?switched=${space}`, 303);
    });
  });

  web.post("/spaces/:space{[0-9]{1,9}}/name", async (c) => {
    const space = Number(c.req.param("space"));
    const { name } = await c.req.parseBody();
    const typed = typeof name === "string" ? name : "";
    return atMembers(c, space, async () => {
      try {
        await c.get("reach").spaces.rename(space, typed);
      } catch (error) {
        if (!(error instanceof InvalidSpaceName)) throw error;
        const refused = { typed, text: `Nothing was changed: ${error.message}` };
        return c.html(await spacePage(c, await spaceList(c, space), { refused }), 422);
      }
      return c.redirect(`${settingsPath.space(space)}&renamed`, 303);
    });
  });

  async function membersPage(c: Context<WebEnv>, list: MemberList, outcome: Pick<MembersPageProps, "notice" | "refused"> = {}) {
    rememberSpace(c, list.id);
    return <MembersPage {...list} viewer={await viewer(c)} you={c.get("person").userId} canEmail={sendEmail !== undefined} {...outcome} />;
  }

  async function spacePage(c: Context<WebEnv>, list: MemberList, outcome: { renamed?: boolean; refused?: { typed: string; text: string }; notice?: SettingsNotice } = {}) {
    rememberSpace(c, list.id);
    return <SpacePage viewer={await viewer(c)} list={list} canEmail={sendEmail !== undefined} {...outcome} />;
  }

  // Emails the link that confirms a step of the deletion to who asked for it, on a Rulark that sends email.
  async function askToDelete(c: Context<WebEnv>, space: number, input: { kind: LinkKind; typedName?: string }) {
    return atSpace(c, space, async () => {
      if (!sendEmail) throw new InvalidMember("This Rulark sends no email, so its operator deletes spaces.");
      const { token, name, email } = await c.get("reach").deletion.ask(space, input);
      const link = `${new URL(c.req.url).origin}/delete-space?${new URLSearchParams({ token })}`;
      if (!(await trySending(sendEmail, confirmDeletionEmail({ to: email, space: name, kind: input.kind, link }), "deletion.email_failed", { space }))) {
        return changedSpace(c, space, { text: "Rulark could not send the confirmation email, so nothing changed. Try again later.", refused: true });
      }
      return changedSpace(c, space, { text: `Rulark sent a link to ${email}. Open it within an hour to confirm; nothing changes until you do.` });
    });
  }

  web.post("/spaces/:space{[0-9]{1,9}}/delete", (c) => askToDelete(c, Number(c.req.param("space")), { kind: "schedule" }));

  web.post("/spaces/:space{[0-9]{1,9}}/delete-now", async (c) => {
    const { name } = await c.req.parseBody();
    return askToDelete(c, Number(c.req.param("space")), { kind: "now", typedName: typeof name === "string" ? name : "" });
  });

  web.post("/spaces/:space{[0-9]{1,9}}/keep", (c) => {
    const space = Number(c.req.param("space"));
    return atSpace(c, space, async () => {
      await c.get("reach").deletion.cancel(space);
      return changedSpace(c, space, { text: "The deletion is canceled. The space takes changes again." });
    });
  });

  // The page of a confirmation link, whose token waits in a cookie while the person signs in, as an invite's does.
  web.get("/delete-space", (c) =>
    confirmation(c, async () => {
      const token = getCookie(c, DELETION_COOKIE) ?? "";
      return c.html(<ConfirmDeletionPage link={await c.get("reach").deletion.read(token)} token={token} />);
    }),
  );

  web.post("/delete-space", (c) =>
    confirmation(c, async () => {
      const { token } = await c.req.parseBody();
      const { space, name, deletesAt, administrators, failure } = await c.get("reach").deletion.confirm(typeof token === "string" ? token : "");
      deleteCookie(c, DELETION_COOKIE, { path: "/delete-space" });
      if (failure) {
        log("space.erasure_failed", { space, error: describeError(failure) });
        return c.html(<OutcomePage title={`${name} is not erased yet`} message={`Rulark could not erase ${name} now. It tries again within a day.`} refused />, 500);
      }
      if (!deletesAt) {
        log("space.erased", { space });
        return c.html(<OutcomePage title={`${name} is deleted`} message={`Everything in ${name} is erased.`} />);
      }
      const link = `${new URL(c.req.url).origin}${settingsPath.space(space)}`;
      if (sendEmail) {
        for (const to of administrators) await trySending(sendEmail, scheduledDeletionEmail({ to, space: name, by: c.get("person").login, deletesAt, link }), "deletion.email_failed", { space });
      }
      return c.html(<OutcomePage title={`${name} will be deleted`} message={`${name} takes no changes now, and everything in it is erased after ${deletesAt.toISOString().slice(0, 10)}. Who administers it can cancel until then.`} />);
    }),
  );

  async function confirmation(c: Context<WebEnv>, run: () => Promise<Response>) {
    try {
      return await run();
    } catch (error) {
      if (!(error instanceof InvalidMember || error instanceof MissingRole)) throw error;
      return c.html(c.req.method === "POST" ? <OutcomePage title="Nothing was deleted" message={error.message} refused /> : <MessagePage title="Link not valid" message={error.message} />, 404);
    }
  }

  // Says whether the email went. The log gets no message, which can quote the address (OBSERVABILITY.md §4).
  async function trySending(send: SendEmail, email: Email, event: string, context: { space?: number } = {}): Promise<boolean> {
    try {
      await send(email);
      return true;
    } catch (error) {
      log(event, { ...context, error: describeEmailError(error) });
      return false;
    }
  }

  async function changedSpace(c: Context<WebEnv>, space: number, notice: SettingsNotice) {
    return c.html(await spacePage(c, await c.get("reach").members.list(space), { notice }));
  }

  // Answers what the person asked for, or the page of the space with the reason Rulark refused it.
  async function atSpace(c: Context<WebEnv>, space: number, answer: () => Promise<Response>) {
    try {
      return await answer();
    } catch (error) {
      if (!(error instanceof InvalidMember)) throw error;
      return c.html(await spacePage(c, await spaceList(c, space), { notice: { text: error.message, refused: true } }), 422);
    }
  }

  // Answers what the person asked for, or the page with the reason Rulark refused it: that of the product whose roles the form
  // gives, or else the members of the space they acted in, or of their own when they are not in that one.
  async function atMembers(c: Context<WebEnv>, space: number | undefined, answer: () => Promise<Response>, refused?: Omit<RefusedMembersForm, "text">) {
    try {
      return await answer();
    } catch (error) {
      if (!(error instanceof InvalidMember || error instanceof InvalidInvite)) throw error;
      const view = await spaceList(c, space);
      const hasForm = refused && view.id === space && (refused.member === null || view.members.some((m) => m.userId === refused.member));
      const notice = { text: error.message, refused: true as const };
      if (refused?.product !== undefined && view.id === space) {
        const page = await productPage(c, refused.product, ({ product, list }) => {
          const listed = hasForm && list.administered.some((p) => p.prefix === product.prefix);
          return listed ? { refusedPeople: { ...refused, text: error.message } } : { notice };
        });
        if (page) return c.html(page, 422);
      }
      return c.html(await membersPage(c, view, hasForm && refused.product === undefined ? { refused: { ...refused, text: error.message } } : { notice }), 422);
    }
  }

  // The page after a change in the space.
  async function changedMembers(c: Context<WebEnv>, space: number, notice: MembersNotice) {
    return c.html(await membersPage(c, await c.get("reach").members.list(space), { notice }));
  }

  web.get("/settings/members", (c) => {
    const space = spaceInQuery(c);
    return atMembers(c, space, async () => {
      const view = await c.get("reach").members.list(space);
      // The address reports whose roles were saved, so it is said only of a member.
      const member = view.members.find((m) => m.userId === c.req.query("saved"));
      return c.html(await membersPage(c, view, { notice: member && { text: `The roles of ${member.login} are saved.` } }));
    });
  });

  web.post("/members/:member/roles", async (c) => {
    const member = c.req.param("member");
    const form = await c.req.parseBody({ all: true });
    const space = readSpace(form.space);
    const ticked = readRoles(form.role);
    const change = async () => {
      await c.get("reach").members.setRoles(space, member, { roles: ticked, shown: readRoles(form.shown) });
      return c.redirect(`/settings/members?${new URLSearchParams({ space: String(space), saved: member })}`, 303);
    };
    return atMembers(c, space, change, { member, ticked });
  });

  // The roles of a member on one product, from the form of who the product lists and from the one that adds a person.
  async function changeProductRoles(c: Context<WebEnv>, member: string, product: string, form: Record<string, string | File | (string | File)[]>) {
    const space = readSpace(form.space);
    const ticked = readRoles(form.role);
    // A role needs the product, so ticking one includes the person, and so does adding them.
    const included = form.included === "yes" || ticked.length > 0 || form.member !== undefined;
    const change = async () => {
      // The ticks of the roles stay when the person unticks only Included, and saving them as they are would keep the access.
      if (form.was === "included" && form.included !== "yes" && ticked.length > 0) throw new InvalidMember("Nothing was changed: to remove the person from this product, untick their roles on it too.");
      // Read before the change, which can be the one that takes this person out of the space.
      const { space: name } = await c.get("reach").members.list(space);
      const { stays, login } = await c.get("reach").members.setProductRoles(space, member, product, { roles: included ? ticked : null, shown: form.was === "included" ? readRoles(form.shown) : null });
      if (included) return c.redirect(`${settingsPath.product(product.toUpperCase())}?${new URLSearchParams({ people: member })}`, 303);
      if (!stays && member === c.get("person").userId) return leftSpace(c, name);
      const removed = (list: MemberList) => {
        const from = list.products.find((p) => p.prefix === product.toUpperCase());
        // Who does not administer the whole space may not see the person's other products, so this does not say whether there are any.
        const left = list.administers && !stays ? ` ${login} had access to no other product, and is no longer in this space.` : "";
        return { notice: { text: `${login} is no longer included in ${from ? productLabel(from, list.products) : product}.${left}` } };
      };
      // Who took themselves out of a restricted product no longer has its page.
      const page = await productPage(c, product, ({ list }) => removed(list));
      if (page) return c.html(page);
      const list = await c.get("reach").members.list(space);
      return c.html(await membersPage(c, list, removed(list)));
    };
    return atMembers(c, space, change, { member, product: product.toUpperCase(), included: form.included === "yes" || form.member !== undefined, ticked });
  }

  web.post("/members/:member/products/:product", async (c) => changeProductRoles(c, c.req.param("member"), c.req.param("product"), await c.req.parseBody({ all: true })));

  web.post("/products/:product/people", async (c) => {
    const form = await c.req.parseBody({ all: true });
    return changeProductRoles(c, typeof form.member === "string" ? form.member : "", c.req.param("product"), form);
  });

  web.post("/members/:member/remove", async (c) => {
    const space = readSpace((await c.req.parseBody()).space);
    return atMembers(c, space, async () => {
      const login = await c.get("reach").members.remove(space, c.req.param("member"));
      return changedMembers(c, space, { text: `${login} is no longer in this space.` });
    });
  });

  web.post("/members/leave", async (c) => {
    const space = readSpace((await c.req.parseBody()).space);
    return atMembers(c, space, async () => {
      const name = await c.get("reach").members.leave(space);
      return leftSpace(c, name);
    });
  });

  function leftSpace(c: Context<WebEnv>, name: string) {
    return c.html(<OutcomePage title={`You left ${name}`} message={`You and your agents no longer see the products and Rules of ${name}.`} />);
  }

  web.post("/invites", async (c) => {
    const form = await c.req.parseBody({ all: true });
    const space = readSpace(form.space);
    const ticked = readRoles(form.role);
    const email = typeof form.email === "string" ? form.email.trim() : "";
    const whole = form.access === "whole";
    const products = [form.product ?? []].flat().filter((p) => typeof p === "string");
    const change = async () => {
      if (email && !z.email().safeParse(email).success) throw new InvalidInvite("This is not an email address. Correct it, or leave it empty to only copy the link.");
      if (whole === products.length > 0) throw new InvalidInvite(whole ? "You chose the whole space and ticked products too. Choose one of the two." : "Say what the person gets access to: the whole space, or at least one product.");
      const to = sendEmail && email ? email : null;
      const { token, space: name } = await c.get("reach").members.invite(space, { roles: ticked, products: whole ? null : products, email: to });
      const link = `${new URL(c.req.url).origin}/join?${new URLSearchParams({ token })}`;
      if (!sendEmail || !to) return changedMembers(c, space, { text: "The invite is ready. Send this link to the person.", link });
      if (!(await trySending(sendEmail, inviteEmail({ to, invitedBy: c.get("person").login, space: name, partial: !whole, roles: ticked, link }), "invite.email_failed"))) {
        return changedMembers(c, space, { text: `Rulark could not send the email to ${to}. The invite is open: send this link yourself.`, link, refused: true });
      }
      return changedMembers(c, space, { text: `The invite is on its way to ${to}. You can also send this link yourself.`, link });
    };
    return atMembers(c, space, change, { member: null, ticked, email, access: form.access === undefined ? undefined : whole ? "whole" : "products", products });
  });

  web.post("/invites/:invite{[0-9]{1,9}}/cancel", async (c) => {
    const space = readSpace((await c.req.parseBody()).space);
    return atMembers(c, space, async () => {
      await c.get("reach").members.cancelInvite(space, Number(c.req.param("invite")));
      return changedMembers(c, space, { text: "The invite is cancelled, and its link no longer works." });
    });
  });

  // The page of an invite link, whose token waits in a cookie while the person signs in (src/web/sign-in.tsx).
  web.get("/join", (c) =>
    join(c, async () => {
      const token = getCookie(c, INVITE_COOKIE) ?? "";
      const invitation = await c.get("reach").invitation(token).read();
      if (invitation.complete) return c.html(<MessagePage title={`You are in ${invitation.space}`} message="You already have everything this invite gives, so you do not need it." />);
      return c.html(<JoinPage invitation={invitation} login={c.get("person").login} token={token} />);
    }),
  );

  web.post("/join", (c) =>
    join(c, async () => {
      const { token, member } = await c.req.parseBody();
      const space = await c.get("reach").invitation(typeof token === "string" ? token : "").accept();
      deleteCookie(c, INVITE_COOKIE, { path: "/join" });
      return c.html(<OutcomePage title={member ? `You are in ${space}` : `You joined ${space}`} message={`You are in ${space}, and you see the products and Rules you were given access to.`} />);
    }),
  );

  async function join(c: Context<WebEnv>, run: () => Promise<Response>) {
    try {
      return await run();
    } catch (error) {
      if (!(error instanceof InvalidInvite || error instanceof InvalidMember)) throw error;
      const [title, status] = error instanceof InvalidInvite ? (["Invite not valid", 404] as const) : ([error instanceof SpaceFull ? "You cannot join now" : "Nobody to join", 422] as const);
      // After the form, the person hears why they did not join.
      return c.html(c.req.method === "POST" ? <OutcomePage title={title} message={error.message} refused /> : <MessagePage title={title} message={error.message} />, status);
    }
  }

  const otherErrors = errorPage(log);
  web.onError((error, c) => {
    if (error instanceof SpaceBlocked) return c.html(<RefusalPage title="Space blocked" message={error.message} sent={c.req.method === "POST"} />, 403);
    return error instanceof NoSpace ? c.html(<NoSpacePage login={c.get("person").login} message={error.message} withGitHub={withGitHub} />, 403) : otherErrors(error, c);
  });

  return web;
}

// The Rule exists, and does not allow this action as it is now, with this text or to this person.
function isRefusal(error: unknown): error is InvalidRule | MissingRole {
  return error instanceof MissingRole || (error instanceof InvalidRule && !(error instanceof MalformedRuleId));
}

function refusalStatus(error: InvalidRule | MissingRole) {
  return error instanceof MissingRole ? 403 : 422;
}

function refusalText({ message }: Error): string {
  return `Nothing was changed: ${message}${/[.!?]$/.test(message) ? "" : "."}`;
}

// For every web page, the sign-in pages included: a sub-app's onError applies only to its own routes.
export function errorPage(log: Log): ErrorHandler {
  return (error, c) => {
    if (error instanceof HTTPException) return error.getResponse();
    if (error instanceof SpaceFrozen) return c.html(<MessagePage title="This space is being deleted" message={`Nothing was changed: ${error.message}`} />, 409);
    if (error instanceof RuleNotFound || error instanceof MalformedRuleId) {
      return c.html(<MessagePage title="Rule not found" message={`There is no Rule with the id ${c.req.param("id")}.`} />, 404);
    }
    if (error instanceof MissingRole) return c.html(<MessagePage title="You do not have the role for this" message={`Nothing was changed: ${error.message}`} />, 403);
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

function readRoles(field: string | File | (string | File)[] | undefined): Role[] {
  return roles.filter((r) => [field ?? []].flat().includes(r));
}

// The Approve and Withdraw forms carry the content the person reviewed (see approveRule).
const reviewedShape = z.object({ sentence: z.string(), examples: z.array(z.string()), reason: z.string().nullable(), changeReason: z.string().nullable(), approvalWithdrawals: z.array(z.unknown()), approved: z.number().nullable(), lastQuestion: z.number(), lowImpactBecause: z.string().nullable() });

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
