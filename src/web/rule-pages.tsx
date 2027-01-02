import type { Child } from "hono/jsx";
import { asWords, citedIds } from "../core/citations";
import { type ChangeView, changeViews, openView } from "../core/preferences";
import { untakenRange } from "../core/deltas";
import { type MarkName, markNames } from "../core/marks";
import { type Product, productLabel } from "../core/products";
import type { RolesIn } from "../core/access";
import { hasAny, type Role, rolesToMove } from "../core/roles";
import { type ApprovalWithdrawal, approvalSeen, archiveSeen, citersOf, currentVersions, latestApproved, newestVersion, previewApproval, lastQuestion, type Delta, delta, type HistoryEntry, type MoveKind, moveRefusal, openQuestions, priorities, type Question, questionSeen, type Rule, type RuleRecord, type RuleVersion, type Take, wasApproved } from "../core/rules";
import { HiddenFields, Icon, type IconName, RulesLayout, Time, type Viewer, Via } from "./layout";
import { citedAt, CitedRules, Sentence } from "./cited-rule";
import { changeViewNames } from "./preferences-page";
import { exampleDiff } from "./example-diff";
import { FilterBar } from "./filter-bar";
import { agentWrote, type Filter, filterFields, type Group, groups, isFiltering, matches, nextWaiting, noFilter, priorityNames, rulePath, waitingPosition, withQuery } from "./rule-index";
import { WaitingPane } from "./waiting-pane";
import { wordDiff } from "./word-diff";

const formActionNames = ["withdraw", "withdraw_approval", "question", "answer", "archive", "unarchive", "put_in_icebox", "take_out_of_icebox"] as const;
export type FormAction = (typeof formActionNames)[number];

export const actionResults = ["approved", "nothing-to-approve", "pending-changed", "question-asked", "priority", "refinement", "marked", ...formActionNames] as const;
export type ActionResult = (typeof actionResults)[number];

// A form Rulark refused, with what the person typed, so they can send it again.
export interface RefusedForm {
  action: FormAction;
  target: number;
  text: string;
}

// What the page says first after an action. The script shows an outcome of an action on a Rule over the page.
export interface Notice {
  text: string;
  refused?: RefusedForm | true;
  // About the space, not about a Rule, so it stays in the page.
  space?: true;
  // The Rule the notice is about, when another Rule is open. The text names it, and the name links to it.
  about?: string;
}

// The Rules picked in the list to archive together, sent back when Rulark refused them.
export interface Selection {
  ids: string[];
  text: string;
  refused: string;
  // Those refused because they changed after the page was loaded.
  changed: string[];
}

// Everything a Rule page shows besides the Rule itself.
interface Context {
  // How a pending change opens for this person.
  changeView?: ChangeView;
  filter: Filter;
  records: RuleRecord[];
  // What approving the pending version of the open Rule would do.
  preview?: Preview;
  products: Product[];
  rolesIn: RolesIn;
  refused?: RefusedForm;
}

type Preview = ReturnType<typeof previewApproval>;

export function RulesPage(props: {
  // Every Rule, by product, then by Area and then by id.
  records: RuleRecord[];
  products: Product[];
  open: (RuleRecord & { history: HistoryEntry[] }) | undefined;
  // The person asked for the open Rule, instead of getting the first one of the list.
  reading: boolean;
  // The address names nothing to show, so what waits takes the place of a Rule.
  home: boolean;
  filter: Filter;
  viewer: Viewer;
  notice?: Notice;
  selection?: Selection;
  mcpUrl: string;
}) {
  const { records, products, open, reading, home, filter, viewer, notice, selection, mcpUrl } = props;
  const rules = records.map((r) => r.rule);
  const preview = open?.rule.pending ? previewApproval(records, open.rule.id) : undefined;
  const context = { filter, records, preview, products, changeView: openView(viewer.preferences), rolesIn: viewer.rolesIn, refused: typeof notice?.refused === "object" ? notice.refused : undefined };
  const waiting = home && rules.length > 0;
  const title = reading && open ? `${open.rule.id}: ${asWords(currentVersions(open.rule)[0]!.sentence)}` : "Rules";
  const index = <RuleIndex rules={rules} products={products} filter={filter} openId={open?.rule.id} reading={reading} home={waiting} selection={selection} rolesIn={viewer.rolesIn} space={viewer.spaceId} />;
  return (
    <RulesLayout title={title} viewer={viewer} filter={filter} reading={reading || rules.length === 0} hasRule={!waiting && open !== undefined} home={waiting}>
      {!waiting && index}
      <div class="pane">
        {/* It scrolls on its own, so the keyboard has to reach it. */}
        <section id="rule" class="read" aria-label={open ? open.rule.id : waiting ? "Waiting for approval" : "Rule"} tabindex={0} data-rule={open?.rule.id}>
          <div class="inner">
            {reading && (
              <a class="button small back" href={`${withQuery("/", filter)}${open ? `#at-${open.rule.id}` : ""}`}>
                All Rules
              </a>
            )}
            {notice && <NoticeView notice={notice} context={context} open={reading ? open : undefined} />}
            {waiting ? <WaitingPane rules={rules} products={products} rolesIn={viewer.rolesIn} /> : open ? <RuleView {...open} position={waitingPosition(rules, open.rule.id, filter)} context={context} /> : rules.length === 0 ? <FirstSteps registered={products.length > 0} roles={viewer.rolesIn(products[0]?.prefix)} mcpUrl={mcpUrl} /> : <p class="soft">No Rule matches. Change the search, or show all Rules.</p>}
          </div>
        </section>
        {open && (
          <div class={`bar ${notice ? "just-acted" : ""}`}>
            <Actions rule={open.rule} approvalLocked={open.approvalLock !== null} endsTake={open.endsTake} next={nextWaiting(rules, open.rule.id, filter)} context={context} />
          </div>
        )}
      </div>
      {/* What waits comes first, as a phone shows it; the styles put it beside the list on a wide screen. */}
      {waiting && index}
    </RulesLayout>
  );
}

// Two products can each have an Area with the same name, so with several products it says which one.
function areaName({ area, product }: Rule, products: Product[]): string {
  return products.length > 1 ? `${productLabel(product, products)} · ${area}` : area;
}

function FirstSteps({ registered, roles, mcpUrl }: { registered: boolean; roles: ReadonlySet<Role>; mcpUrl: string }) {
  return (
    <div class="start">
      <h1>No Rules yet</h1>
      {!registered && (
        <p>
          {roles.has("administers") ? <a href="/settings/new-product">Register your product</a> : "Someone with the Administers role registers the product"}, with a name and the prefix of its Rules.
        </p>
      )}
      <p>Your agent writes Rules through Rulark's MCP server, and {roles.has("approves") ? "you approve them here" : "a person with the Approves role approves them here"}. Connect your agent with one of these commands.</p>
      <p>Claude Code:</p>
      <pre>claude mcp add --transport http rulark {mcpUrl}</pre>
      <p>Codex:</p>
      <pre>codex mcp add rulark --url {mcpUrl}</pre>
      <p>Then ask it, for example: "Write a Rule that a refund never exceeds what the customer paid."</p>
    </div>
  );
}

export function RuleIndex(props: { rules: Rule[]; products: Product[]; filter: Filter; openId: string | undefined; reading: boolean; home?: boolean; selection: Selection | undefined; rolesIn: RolesIn; space: number }) {
  const { rules, products, filter, openId, reading, home, selection, rolesIn, space } = props;
  const found = rules.filter((r) => matches(r, filter));
  const filtered = products.find((p) => p.prefix === filter.product);
  const productName = filtered ? productLabel(filtered, products) : filter.product;
  // Seeing every product is a choice of the person, so it is only ever offered, as a link.
  const everyProduct = { ...filter, product: "", everyProduct: products[0]?.prefix ?? "", area: "" };
  // What the list leaves out: the matches of a search, or else the Rules that wait for approval.
  const elsewhere = filter.product === "" ? 0 : rules.filter((r) => (filter.text !== "" || groups[0].holds(r)) && matches(r, everyProduct) && r.product.prefix !== filter.product).length;
  const narrowed = isFiltering({ ...filter, product: "" });
  return (
    <nav id="index" class="index" aria-label="Rules">
      {/* The open Rule's sentence is the heading of the page; a narrow screen hides it while it shows the list. */}
      {!reading && !home && rules.length > 0 && <h1 class="hidden-text">Rules</h1>}
      <p class="message" data-unpicked hidden></p>
      {rules.length > 0 && <FilterBar rules={rules} products={products} filter={filter} />}
      {elsewhere > 0 && (
        <p class="soft" data-elsewhere>
          <a href={withQuery("/", everyProduct)}>{`${elsewhere} ${filter.text ? "found" : "waiting"} in other products`}</a>
        </p>
      )}
      {found.length === 0 && isFiltering(filter) && (
        <p class="soft">
          No Rule{isFiltering({ ...filter, product: "", area: "" }) && " matches"}
          {filter.text && ` “${filter.text}”`}
          {filter.area && ` in Area ${filter.area}`}
          {productName && ` in ${productName}`}. <a href={withQuery("/", { ...noFilter, everyProduct: products.length > 1 ? everyProduct.everyProduct : "" })}>Show all Rules</a>
        </p>
      )}
      {groups.map((group) => {
        const inGroup = found.filter(group.holds);
        // Few spaces have a version waiting for a cited Rule, so an empty group of them would only take room.
        if (inGroup.length === 0 && (group.id === "approved-waiting" || narrowed || (found.length === 0 && isFiltering(filter)))) return null;
        return (
          <section class={`group ${group.id}`} aria-labelledby={group.id}>
            <h2 id={group.id}>
              {group.name} <span>{inGroup.length}</span>
            </h2>
            {inGroup.length === 0 && <p>{group.empty}</p>}
            {[...Map.groupBy(inGroup, (r) => `${r.product.prefix} ${r.area}`).values()].map((inArea) => (
              <>
                <h3>{areaName(inArea[0]!, filter.product ? [] : products)}</h3>
                <ul>
                  {inArea.map((r) => {
                    // A Rule can be listed in more than one group. "All Rules" returns to it, and it is picked, in the first.
                    const again = groups.slice(0, groups.indexOf(group)).some((g) => g.holds(r));
                    return (
                      <li class="item" id={again ? undefined : `at-${r.id}`}>
                        <Row rule={r} group={group} filter={filter} open={r.id === openId} />
                        {canMove(r, "archive", rolesIn) && !again && (
                          <label class="pick">
                            <input type="checkbox" name="id" value={r.id} form="archive" checked={selection?.ids.includes(r.id)} />
                            <span class="hidden-text">Select {r.id} to archive</span>
                            <input type="hidden" name="textSeen" value={archiveSeen(r)} form="archive" />
                          </label>
                        )}
                        {(group.id === "in-effect" || (group.id === "approved-waiting" && !r.approved)) && <MarksView rule={r} />}
                      </li>
                    );
                  })}
                </ul>
              </>
            ))}
          </section>
        );
      })}
      <ArchiveSelected space={space} rules={rules} products={products} rolesIn={rolesIn} filter={filter} selection={selection} cancel={reading && openId ? rulePath(openId, filter) : withQuery("/", filter)} />
    </nav>
  );
}

// Shown while a Rule in the list is picked (styles.ts): a bar that stays in view, and the form it leads to at the end of
// the list. The script counts the picked Rules and keeps them between pages.
function ArchiveSelected({ space, rules, products, rolesIn, filter, selection, cancel }: { space: number; rules: Rule[]; products: Product[]; rolesIn: RolesIn; filter: Filter; selection: Selection | undefined; cancel: string }) {
  const ids = (own: Rule[]) => own.map((r) => r.id).join(" ");
  const archivable = ids(rules.filter((r) => canMove(r, "archive", rolesIn)));
  // With these two, the script unpicks what the person can no longer archive because they lost a role.
  const own = products.flatMap(({ prefix }) => [...rolesIn(prefix)].map((role) => `${prefix}:${role}`)).sort().join(" ");
  const barred = ids(rules.filter((r) => !hasAny(rolesIn(r.product.prefix), rolesToMove(r, "archive"))));
  return (
    <>
      <p class="picked">
        <a class="button main" href="#archive-reason">
          <span>
            Archive <span data-count>selected Rules</span>
          </span>
        </a>
        <a class="button" href={cancel} data-clear>
          Cancel
        </a>
      </p>
      {/* autocomplete: a browser that goes back must not tick again what the person unpicked. */}
      <form id="archive" class="fields" method="post" action="/archive" autocomplete="off" data-space={space} data-archivable={archivable} data-roles={own} data-barred={barred} data-changed={selection?.changed.join(" ")}>
        <HiddenFields fields={filterFields(filter)} />
        {/* The search can leave a changed Rule out of the list; its new mark still has to go with the next try. */}
        {rules.filter((r) => selection?.changed.includes(r.id)).map((r) => <input type="hidden" name="textSeen" value={archiveSeen(r)} />)}
        {selection && (
          <div class="message refused" role="status" tabindex={-1} autofocus data-url={withQuery("/", filter)}>
            <Icon name="refused" />
            <p>{selection.refused}</p>
          </div>
        )}
        <label>
          Why archive the selected Rules? You can unarchive each one at any time.
          <textarea id="archive-reason" name="text" required>
            {selection?.text}
          </textarea>
        </label>
        <div class="send">
          <button type="submit" class="button main">
            Archive selected
          </button>
        </div>
      </form>
    </>
  );
}

function Row({ rule, group, filter, open }: { rule: Rule; group: Group; filter: Filter; open: boolean }) {
  const { approved, waiting, pending } = rule;
  const inEffect = group.id === "in-effect";
  const latest = latestApproved(rule);
  const shown = inEffect ? approved! : group.id === "approved-waiting" ? waiting! : newestVersion(rule);
  const questions = openQuestions(rule).length;
  const state = {
    waiting: pending && withdrawalOf(pending) ? "Approval withdrawn" : latest ? `Change to v${latest.number}` : rule.wasApproved ? "Change" : "New",
    "approved-waiting": `v${waiting?.number} waits for ${rule.waitingFor.join(", ")}`,
    "in-effect": pending ? `Change waits, v${pending.number}` : holder(rule) ? `Taken by ${holder(rule)!.takenBy}` : "Not taken to build",
    icebox: "",
    archived: "",
  }[group.id];
  const taken = group.id === "in-effect" && !pending ? holder(rule) : undefined;
  return (
    <a class="row" href={rulePath(rule.id, filter)} aria-current={open ? "page" : undefined}>
      <span class="state">
        <Icon name={inEffect ? "in-effect" : stateIcon(rule)} class="state-icon" />
        <span class="id">{rule.id}</span> <PriorityText rule={rule} /> {state && <span>{state}</span>}{" "}
        {taken && <Via via={taken.takenVia} by={taken.takenBy} />}{" "}
        {rule.refinement && (
          <>
            <Icon name="refine" />
            <span>To refine</span> <Via via={rule.refinement.via} by={rule.refinement.by} />{" "}
          </>
        )}
        {questions > 0 && (
          <span class="questions">
            <Icon name="question" />
            {questions}
            <span class="hidden-text">{questions === 1 ? "open question" : "open questions"}</span>
          </span>
        )}
      </span>{" "}
      <span class="sentence">{asWords(shown.sentence)}</span>{" "}
      {/* The mark goes with the text it is about: a row that shows the version in effect while another waits has none. */}
      {agentWrote(rule) && shown === newestVersion(rule) && (
        <span class="wrote">
          <Writer version={shown} />
        </span>
      )}{" "}
      {rule.place !== "active" && (
        <span class="moved">
          {rule.moves.at(-1)!.movedBy}: {rule.moves.at(-1)!.reason} <Via via={rule.moves.at(-1)!.movedVia} by={rule.moves.at(-1)!.movedBy} />
        </span>
      )}
    </a>
  );
}

const markLabels: Record<MarkName, string> = { merged: "Merged", deployed: "Deployed", tested: "Tested" };
const markProofs: Record<MarkName, string> = { merged: "pull request", deployed: "deployment", tested: "CI run" };

// Whether the code has the Rule, production runs it and tests cover it, each with a link to the proof on GitHub.
export function MarksView({ rule }: { rule: Rule }) {
  const shown = markNames.flatMap((name) => (rule.marks[name] ? [{ name, ...rule.marks[name] }] : []));
  if (shown.length === 0) return null;
  return (
    <p class="marks">
      {shown.map(({ name, version, url, outdated, approvalWithdrawn }) => (
        <>
          <a href={url} class={outdated || approvalWithdrawn ? "outdated" : undefined}>
            <Icon name={outdated || approvalWithdrawn ? "outdated" : "done"} />
            {markLabels[name]} v{version}
            {approvalWithdrawn && ", approval withdrawn"}
            {outdated && ", Outdated"}
            <span class="hidden-text">
              : {markProofs[name]} for {rule.id} on GitHub
            </span>
          </a>{" "}
        </>
      ))}
    </p>
  );
}

// The withdrawal that sent this pending version back to wait for approval.
function withdrawalOf(pending: RuleVersion): ApprovalWithdrawal | undefined {
  return pending.approvalWithdrawals.at(-1);
}

function stateIcon({ place, pending, waiting, approved }: Rule): IconName {
  if (place !== "active") return place;
  if (!pending && !waiting) return "in-effect";
  return approved ? "change" : "new";
}

// The latest take nobody released, when it covers the version in effect.
function holder(rule: Rule) {
  return untakenRange(rule) ? undefined : rule.takes.findLast((t) => !t.releasedAt);
}

function NoticeView({ notice: { text, refused, space, about }, context, open }: { notice: Notice; context: Context; open: RuleRecord | undefined }) {
  // The form usually has the text again; when the Rule no longer allows the action, there is no form.
  const lost = typeof refused === "object" && open && !allows(open.rule, refused.action, context.rolesIn, openQuestionIn(open.versions, refused.target), open.approvalLock !== null) ? refused.text.trim() : "";
  const toast = !refused && !space;
  const [before, ...after] = about ? text.split(about) : [text];
  return (
    // Focus moves here after an action, so the outcome is read out first.
    <div class={`message ${refused ? "refused" : toast ? "toast" : ""}`} role="status" tabindex={-1} autofocus data-url={open ? rulePath(open.rule.id, context.filter) : withQuery("/", context.filter)}>
      <Icon name={refused ? "refused" : "done"} />
      <div>
        <p>
          {before}
          {about && (
            <>
              <a href={rulePath(about, context.filter)}>{about}</a>
              {after.join(about)}
            </>
          )}
        </p>
        {lost && (
          <>
            <p>What you wrote:</p>
            <blockquote>{lost}</blockquote>
          </>
        )}
      </div>
      {toast && (
        <button type="button" class="dismiss" aria-label="Dismiss" hidden>
          ×
        </button>
      )}
    </div>
  );
}

export function RuleView({ rule, versions, history, position, context }: { rule: Rule; versions: RuleVersion[]; history: HistoryEntry[]; position?: string; context: Context }) {
  const canPrioritize = rule.place === "active" && context.rolesIn(rule.product.prefix).has("approves");
  const { pending } = rule;
  const approved = latestApproved(rule);
  const version = newestVersion(rule);
  const changes = pending && approved ? delta(approved, pending) : null;
  return (
    <>
      <p class="opened">
        <span class="id">{rule.id}</span> <span class="position">{position}</span>
      </p>
      <p class="meta">
        <span>{areaName(rule, context.products)}</span> <State rule={rule} filter={context.filter} /> {!canPrioritize && <PriorityText rule={rule} />}
        {!canPrioritize && <PrioritySetter rule={rule} />}
      </p>
      {rule.derivedFrom && (
        <p class="meta">
          <span>
            Derived from <a href={rulePath(rule.derivedFrom, context.filter)}>{rule.derivedFrom}</a>
          </span>
        </p>
      )}
      <MarksView rule={rule} />
      {changes ? (
        <ChangeViews approved={approved!} waiting={rule.waiting !== null} pending={pending!} changes={changes} open={context.changeView ?? "diff"} filter={context.filter} />
      ) : (
        <>
          <h1 class="rule">
            <Sentence text={version.sentence} filter={context.filter} />
          </h1>
          {version.changeReason && <ChangeReason reason={version.changeReason} pending={pending !== null} />}
          <Details version={version} changes={null} heading="h2" />
        </>
      )}
      {context.preview && <ApprovalEffects rule={rule} preview={context.preview} context={context} />}
      <Questions rule={rule} context={context} />
      {rule.place === "active" && approved && <Build rule={rule} />}
      {canPrioritize && <PriorityForm rule={rule} context={context} />}
      {rule.place === "active" && <RefinementForm rule={rule} context={context} />}
      <History rule={rule} versions={versions} history={history} context={context} />
      <CitedRules sentences={[...versions, ...(context.preview ? affected(rule, context.preview, context.records).flatMap((r) => currentVersions(r.rule)) : [])].map((v) => v.sentence)} rules={context.records.map((r) => r.rule)} filter={context.filter} />
    </>
  );
}

// A pending change in the three ways a person can read it. It opens in the one they chose; the page's script
// switches between them.
function ChangeViews({ approved, waiting, pending, changes, open, filter }: { approved: RuleVersion; waiting: boolean; pending: RuleVersion; changes: Delta; open: ChangeView; filter: Filter }) {
  const reason = pending.changeReason && <ChangeReason reason={pending.changeReason} pending={true} />;
  const inEffect = `v${approved.number}, ${waiting ? "approved, not in effect yet" : "in effect"}`;
  const waits = `v${pending.number}, waits for approval`;
  return (
    <div class="change">
      <fieldset class="views">
        <legend class="hidden-text">Show this change as</legend>
        {changeViews.map((value) => (
          <label>
            <input type="radio" name="change-view" value={value} checked={value === open} autocomplete="off" />
            <span>{changeViewNames[value]}</span>
          </label>
        ))}
      </fieldset>
      <div class="as-diff">
        <h1 class="rule">
          <Text text={pending.sentence} change={changes.sentence} filter={filter} />
        </h1>
        {reason}
        <Details version={pending} changes={changes} heading="h2" />
      </div>
      {/* Before and after keeps the two sentences together, above what goes with each. */}
      <div class="as-before">
        <p class="label">{inEffect}</p>
        <p class="rule">
          <Sentence text={approved.sentence} filter={filter} />
        </p>
      </div>
      <div class="as-after">
        <p class="label">{waits}</p>
        <h1 class="rule">
          <Sentence text={pending.sentence} filter={filter} />
        </h1>
        {reason}
      </div>
      <div class="as-before">
        <p class="label details">{inEffect}</p>
        <Details version={approved} changes={null} heading="h2" of={`v${approved.number}`} />
      </div>
      <div class="as-after">
        <p class="label details only-both">{waits}</p>
        <Details version={pending} changes={null} heading="h2" of={`v${pending.number}`} />
      </div>
    </div>
  );
}

// Normal is where every Rule starts, so only the others are worth a word.
function PriorityText({ rule: { priority } }: { rule: Rule }) {
  if (priority === "normal") return null;
  const text = `${priorityNames[priority]} priority`;
  return priority === "high" ? <b>{text}</b> : <span>{text}</span>;
}

// Nothing to say of the priority every Rule starts with, until someone sets one.
function PrioritySetter({ rule: { priority, priorityBy, priorityVia } }: { rule: Rule }) {
  if (priorityBy === null && priority === "normal") return null;
  return (
    <span class="soft">
      {priorityBy === null ? "Priority set" : `Priority set by ${priorityBy}`} <Via via={priorityVia} by={priorityBy} />
    </span>
  );
}

function PriorityForm({ rule, context }: { rule: Rule; context: Context }) {
  const { id, priority } = rule;
  return (
    <form class="priority" method="post" action={`/rules/${id}/priority`}>
      <HiddenFields fields={filterFields(context.filter)} />
      <span>Build priority</span>
      {priorities.map((p) => (
        <button type="submit" class="button small" name="priority" value={p} aria-pressed={p === priority ? "true" : "false"} aria-label={`${priorityNames[p]} priority: ${id}`}>
          {p === priority && <Icon name="done" />}
          {priorityNames[p]}
        </button>
      ))}
      <PrioritySetter rule={rule} />
    </form>
  );
}

function Refinement({ rule: { refinement } }: { rule: Rule }) {
  if (!refinement) return null;
  return (
    <span class="soft">
      Marked for refinement by {refinement.by} <Via via={refinement.via} by={refinement.by} />
    </span>
  );
}

function RefinementForm({ rule, context }: { rule: Rule; context: Context }) {
  const { id, refinement } = rule;
  // The actions bar has the button then; a second one with the same name would only repeat it.
  if (blockedByMark(rule, context.rolesIn(rule.product.prefix))) return <p class="refinement"><Refinement rule={rule} /></p>;
  return (
    <form class="refinement" method="post" action={`/rules/${id}/refinement`}>
      <HiddenFields fields={filterFields(context.filter)} />
      <button type="submit" class="button small" name="marked" value={refinement ? "no" : "yes"} aria-label={`${refinement ? "Remove refinement mark" : "Mark for refinement"}: ${id}`}>
        <Icon name="refine" />
        {refinement ? "Remove refinement mark" : "Mark for refinement"}
      </button>
      <Refinement rule={rule} />
    </form>
  );
}

// What an approved version waits for, and what stays in effect meanwhile.
function Waits({ rule, filter }: { rule: Rule; filter: Filter }) {
  const { waiting, waitingFor, approved } = rule;
  if (!waiting) return null;
  return (
    <>
      <b>
        v{waiting.number} approved, waiting for <Ids ids={waitingFor} filter={filter} />
      </b>{" "}
      <span>{approved ? `v${approved.number} stays in effect until then` : "No version in effect"}</span>
    </>
  );
}

function Ids({ ids, filter }: { ids: string[]; filter: Filter }) {
  return (
    <>
      {ids.map((id, i) => (
        <>
          {i > 0 && ", "}
          <a href={rulePath(id, filter)}>{id}</a>
        </>
      ))}
    </>
  );
}

function State({ rule, filter }: { rule: Rule; filter: Filter }) {
  const { place, pending, waiting, approved } = rule;
  const icon = <Icon name={stateIcon(rule)} />;
  if (place !== "active") {
    const move = rule.moves.at(-1)!;
    return (
      <>
        {icon} <b>{place === "icebox" ? "In the icebox" : "Archived"}</b>{" "}
        <span>
          by {move.movedBy} <Via via={move.movedVia} by={move.movedBy} /> on <Time at={move.movedAt} />: {move.reason}
        </span>{" "}
        {pending && <Writer version={pending} />}
      </>
    );
  }
  if (!pending && waiting) {
    return (
      <>
        {icon} <Waits rule={rule} filter={filter} />{" "}
        <span>
          approved by {waiting.approvedBy} <Via via="web" by={waiting.approvedBy} /> on <Time at={waiting.approvedAt!} />
        </span>
      </>
    );
  }
  if (!pending) {
    return (
      <>
        {icon} <b>v{approved!.number} in effect</b>{" "}
        <span>
          approved by {approved!.approvedBy ?? "unknown"} <Via via="web" by={approved!.approvedBy} /> on <Time at={approved!.approvedAt!} />
        </span>
      </>
    );
  }
  const withdrawal = withdrawalOf(pending);
  return (
    <>
      {icon} <b>v{pending.number} waits for approval</b>{" "}
      <span>
        {withdrawal ? (
          <>
            since {withdrawal.withdrawnBy} <Via via="web" by={withdrawal.withdrawnBy} /> withdrew its approval on{" "}
          </>
        ) : (
          "since "
        )}
        <Time at={withdrawal?.withdrawnAt ?? pending.createdAt} />
      </span>{" "}
      <Writer version={pending} />{" "}
      {waiting ? <Waits rule={rule} filter={filter} /> : <span>{approved ? `v${approved.number} stays in effect until then` : rule.wasApproved ? "No version in effect" : "New Rule"}</span>}
    </>
  );
}

function Writer({ version: { createdBy, createdVia } }: { version: RuleVersion }) {
  return (
    <span>
      {createdBy === null ? "Written" : `Written by ${createdBy}`} <Via via={createdVia} by={createdBy} />
    </span>
  );
}

export function ChangeReason({ reason, pending }: { reason: string; pending: boolean }) {
  return (
    <p class="why">
      <span class="soft">{pending ? "Why this change:" : "Why it changed:"}</span> {reason}
    </p>
  );
}

// The text of a version, with what the change does to it marked in place.
// filter: the text is a sentence, so it holds citations.
export function Text({ text, change, filter }: { text: string; change?: { from: string | null; to: string | null } | null; filter?: Filter }) {
  const show = (words: string) => (filter ? <Sentence text={words} filter={filter} /> : words);
  if (!change) return <>{show(text)}</>;
  const { from, to } = change;
  const parts = from && to ? wordDiff(from, to) : null;
  if (!parts) {
    return (
      <>
        {from && <Removed>{show(from)}</Removed>}
        {from && to && " "}
        {to && <Added>{show(to)}</Added>}
      </>
    );
  }
  return (
    <>
      {parts.map(({ kind, text: words }, i) => (
        <>
          {i > 0 && " "}
          {kind === "removed" ? <Removed>{show(words)}</Removed> : kind === "added" ? <Added>{show(words)}</Added> : show(words)}
        </>
      ))}
    </>
  );
}

// Lines mark removals and additions for the eye, and the hidden word for a screen reader (ACCESSIBILITY.md §4).
function Removed({ children }: { children: Child }) {
  return (
    <del>
      <span class="hidden-text">Removed: </span>
      {children}
    </del>
  );
}

function Added({ children }: { children: Child }) {
  return (
    <ins>
      <span class="hidden-text">Added: </span>
      {children}
    </ins>
  );
}

// heading: one level below what the version sits under.
// of: tells the headings of two versions apart for someone who moves by heading.
function Details({ version, changes, heading: H, of }: { version: RuleVersion; changes: Delta | null; heading: "h2" | "h3"; of?: string }) {
  const which = of && <span class="hidden-text">, {of}</span>;
  const { examples, reason } = version;
  return (
    <div class="columns">
      <div>
        <H class="label">Examples{which}</H>
        {examples.length === 0 && !changes?.examples ? (
          <p class="soft">None</p>
        ) : changes?.examples ? (
          <ChangedExamples {...changes.examples} />
        ) : (
          <ul class="examples">
            {examples.map((e) => (
              <li>{e}</li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <H class="label">Why this Rule exists{which}</H>
        {reason || changes?.reason ? (
          <p>
            <Text text={reason ?? ""} change={changes?.reason} />
          </p>
        ) : (
          <p class="soft">No reason recorded</p>
        )}
      </div>
    </div>
  );
}

// The new list in its order, after the examples that are gone. Their order is part of the version (ADR 0002).
function ChangedExamples({ from, to }: { from: string[]; to: string[] }) {
  const { removed, items, reordered } = exampleDiff(from, to);
  return (
    <>
      {reordered && <p class="note">The examples changed order. This is the new order.</p>}
      <ul class="examples">
        {removed.map((e) => (
          <li>
            <Removed>{e}</Removed>
          </li>
        ))}
        {items.map((e) => (
          <li>
            <Text text={e.to} change={e.from === e.to ? null : e} />
          </li>
        ))}
      </ul>
    </>
  );
}

function Questions({ rule, context }: { rule: Rule; context: Context }) {
  const asked = currentVersions(rule).flatMap((version) => version.questions.map((question) => ({ version, question })));
  if (asked.length === 0) return null;
  return (
    <section class="questions-list" aria-labelledby="questions">
      <h2 class="label" id="questions">
        Questions
      </h2>
      {asked.map(({ version, question }) => (
        <QuestionView rule={rule} version={version} question={question} context={context} />
      ))}
    </section>
  );
}

function QuestionView({ rule, version, question, context }: { rule: Rule; version: RuleVersion; question: Question; context: Context }) {
  const { id, reason, askedBy, askedVia, askedAt, answer, answeredBy, answeredVia, answeredAt } = question;
  return (
    <div class="question">
      <p>{reason}</p>
      <p class="soft">
        {askedBy} <Via via={askedVia} by={askedBy} /> asked about v{version.number} on <Time at={askedAt} />
      </p>
      {answeredAt ? (
        <>
          <p>{answer}</p>
          <p class="soft">
            {answeredBy} <Via via={answeredVia} by={answeredBy} /> answered on <Time at={answeredAt} />
          </p>
        </>
      ) : rule.place !== "active" ? (
        <p class="soft">{rule.place === "icebox" ? "It can be answered once the Rule is out of the icebox." : "It can be answered once the Rule is unarchived."}</p>
      ) : !allows(rule, "answer", context.rolesIn, true) ? null : (
        <TextAction rule={rule} action="answer" context={context} question={id} name="Answer" about={`the question “${reason}”`} label="Your answer" send="Send answer" small />
      )}
    </div>
  );
}

// Who took the version in effect to build it. Without a tracker, that is all Rulark knows about its progress.
function Build({ rule }: { rule: Rule }) {
  const untaken = untakenRange(rule);
  const take = holder(rule);
  return (
    <div class="build">
      <Icon name="build" />
      <p>
        {rule.waiting && <span>v{rule.waiting.number} is not approved to be built until it takes effect, after {rule.waitingFor.join(", ")}. </span>}
        {untaken ? (
          <>
            Nobody took v{untaken.to} to build yet. <span class="soft">{untaken.from === null ? "Its Delta is the whole Rule." : `Its Delta runs from v${untaken.from} to v${untaken.to}.`}</span>
          </>
        ) : (
          <>
            {take!.takenBy} <Via via={take!.takenVia} by={take!.takenBy} /> took v{take!.toVersion} to build{" "}
            <span class="soft">
              on <Time at={take!.takenAt} />
            </span>
          </>
        )}
      </p>
    </div>
  );
}

// Everything that happened to the Rule, latest first: one line each, and a version opens to its text and its changes.
function History({ rule, versions, history, context }: { rule: Rule; versions: RuleVersion[]; history: HistoryEntry[]; context: Context }) {
  const moved = { icebox: "Put in the icebox", archived: "Archived", active: "Brought back" };
  const range = (from: number | null, to: number) => (from === null ? `the Delta up to v${to}` : `the Delta from v${from} to v${to}`);
  const line = (at: Date, text: Child) => ({
    at,
    view: (
      <p class="entry">
        <span>{text}</span>
      </p>
    ),
  });
  // What happened to approvals that were withdrawn, also on a version that waits again and has no entry of its own.
  const withdrawn = versions.flatMap((v) =>
    v.approvalWithdrawals.flatMap((w) => [
      line(
        w.approvedAt,
        <>
          {w.approvedBy} <Via via="web" by={w.approvedBy} /> approved v{v.number} on <Time at={w.approvedAt} />
          <CitedThen version={v} at={w.approvedAt} context={context} />
        </>,
      ),
      line(
        w.withdrawnAt,
        <>
          {w.withdrawnBy} <Via via="web" by={w.withdrawnBy} /> withdrew the approval of v{v.number} on <Time at={w.withdrawnAt} />: {w.reason}
        </>,
      ),
    ]),
  );
  const events = [
    ...history.map((entry) => ({ at: endOf(entry.version), view: <HistoryVersion rule={rule} versions={versions} entry={entry} context={context} /> })),
    ...withdrawn.toReversed(),
    ...rule.moves.toReversed().map((m) =>
      line(
        m.movedAt,
        <>
          {moved[m.to]} by {m.movedBy} <Via via={m.movedVia} by={m.movedBy} /> on <Time at={m.movedAt} />: {m.reason}
        </>,
      ),
    ),
    ...rule.takes.toReversed().flatMap((t) => [
      ...(t.releasedAt
        ? [
            line(
              t.releasedAt,
              <>
                {t.releasedBy} <Via via={t.releasedVia} by={t.releasedBy} /> released {range(t.fromVersion, t.toVersion)} on <Time at={t.releasedAt} />: {t.releaseReason}
              </>,
            ),
          ]
        : []),
      line(
        t.takenAt,
        <>
          {t.takenBy} <Via via={t.takenVia} by={t.takenBy} /> took {range(t.fromVersion, t.toVersion)} on <Time at={t.takenAt} />
          {t.pullRequest !== null && (
            <>
              . {t.pullRequestBy === null ? "Pull request recorded" : `Pull request recorded by ${t.pullRequestBy}`} <Via via={t.pullRequestVia} by={t.pullRequestBy} />
            </>
          )}
        </>,
      ),
    ]),
  ].sort((a, b) => b.at.getTime() - a.at.getTime());
  if (events.length === 0) return null;
  return (
    <section class="history" aria-labelledby="history">
      <h2 class="label" id="history">
        History
      </h2>
      <ul>
        {events.map((e) => (
          <li>{e.view}</li>
        ))}
      </ul>
    </section>
  );
}

function CitedThen({ version, at, context }: { version: RuleVersion; at: Date; context: Context }) {
  if (citedIds(version.sentence).length === 0) return null;
  return <>. Cited then: {citedAt(version, at, context.records)}</>;
}

// The Rules that approving the pending version concerns: the ones it would wait for, the ones that cite this one and the
// others it puts into effect.
function affected(rule: Rule, { waitsFor, takeEffect }: Preview, records: RuleRecord[]): RuleRecord[] {
  const citers = citersOf(records, rule.id);
  return records.filter((r) => r.rule.id !== rule.id && (waitsFor.includes(r.rule.id) || takeEffect.has(r.rule.id) || citers.includes(r)));
}

// Shown before a person approves (RULARK-284).
function ApprovalEffects({ rule, preview, context }: { rule: Rule; preview: Preview; context: Context }) {
  const { waitsFor, takeEffect } = preview;
  const citers = citersOf(context.records, rule.id);
  const listed = affected(rule, preview, context.records);
  const groups = [
    { id: "waits-for", title: "Rules this version would wait for", records: listed.filter((r) => waitsFor.includes(r.rule.id)) },
    { id: "citers", title: "Rules that cite this one", records: listed.filter((r) => citers.includes(r)) },
    { id: "takes-effect", title: "Other Rules this approval puts into effect", records: listed.filter((r) => takeEffect.has(r.rule.id) && !citers.includes(r)) },
  ].filter((g) => g.records.length > 0);
  if (groups.length === 0 && waitsFor.length === 0) return null;
  return (
    <>
      {waitsFor.length > 0 && (
        <p>
          Once approved, v{rule.pending!.number} waits for <Ids ids={waitsFor} filter={context.filter} /> before it takes effect.
        </p>
      )}
      {groups.map((g) => (
        <section class="citers" aria-labelledby={g.id}>
          <h2 class="label" id={g.id}>
            {g.title}
          </h2>
          <ul>
            {g.records.map((r) => (
              <li>
                <AffectedRule rule={r.rule} takesEffect={takeEffect.has(r.rule.id)} filter={context.filter} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}

function AffectedRule({ rule, takesEffect, filter }: { rule: Rule; takesEffect: boolean; filter: Filter }) {
  const versions = [
    { version: rule.approved, state: "in effect" },
    { version: rule.waiting, state: "approved, not in effect yet" },
    { version: rule.pending, state: "waits" },
  ].flatMap(({ version, state }) => (version ? [{ ...version, state }] : []));
  const differ = new Set(versions.map((v) => v.sentence)).size > 1;
  return (
    <>
      <a class="id" href={rulePath(rule.id, filter)}>
        {rule.id}
      </a>
      {takesEffect && <span> Approving puts it into effect.</span>}
      {(differ ? versions : versions.slice(0, 1)).map((v) => (
        <p>
          {differ && <span class="soft">{`v${v.number}, ${v.state}: `}</span>}
          <Sentence text={v.sentence} filter={filter} />
        </p>
      ))}
    </>
  );
}

// When a version stopped being pending: a version in the history was approved, withdrawn or replaced, or lost its approval.
function endOf(version: RuleVersion): Date {
  return (version.approvedAt ?? version.withdrawnAt ?? version.replacedAt ?? version.approvalWithdrawals.at(-1)?.withdrawnAt)!;
}

function HistoryVersion({ rule, versions, entry: { version, comparedWith, delta: changes }, context }: { rule: Rule; versions: RuleVersion[]; entry: HistoryEntry; context: Context }) {
  const { number, approvedAt, approvedBy, withdrawnAt, withdrawnBy, withdrawnVia, withdrawnReason } = version;
  const ended = approvedAt
    ? `Approved by ${approvedBy ?? "unknown"}`
    : withdrawnAt
      ? `Withdrawn by ${withdrawnBy ?? "unknown"}`
      : version.replacedAt
        ? // The version that took its place was written in the same transaction.
        `Replaced by v${versions.find((v) => v.createdAt.getTime() === version.replacedAt!.getTime())?.number ?? number + 1}${version.approvalWithdrawals.length === 0 ? " after a question" : ""}`
        : `Approval withdrawn by ${version.approvalWithdrawals.at(-1)!.withdrawnBy}`;
  return (
    <details open={context.refused?.action === "answer" && openQuestionIn([version], context.refused.target)}>
      <summary class="entry">
        <Icon name="chevron" />
        <span class="id">v{number}</span>
        <span>
          {ended} {(approvedAt || withdrawnAt) && <Via via={approvedAt ? "web" : withdrawnVia} by={approvedAt ? approvedBy : withdrawnBy} />}
          {!approvedAt && !withdrawnAt && !version.replacedAt && <Via via="web" by={version.approvalWithdrawals.at(-1)!.withdrawnBy} />} on <Time at={endOf(version)} />
          {approvedAt && <CitedThen version={version} at={approvedAt} context={context} />}
          {withdrawnReason && `: ${withdrawnReason}`}
        </span>
      </summary>
      <div class="version">
        <p class="soft">
          <Writer version={version} />
        </p>
        {changes && <p class="soft">{wasApproved(version) ? `What it changed in v${comparedWith}:` : `What it would have changed in v${comparedWith}. It never took effect.`}</p>}
        <p>
          <Text text={version.sentence} change={changes?.sentence} filter={context.filter} />
        </p>
        {version.changeReason && <ChangeReason reason={version.changeReason} pending={false} />}
        <Details version={version} changes={changes} heading="h3" />
        {/* Questions on the version in effect are above. */}
        {!currentVersions(rule).some((v) => v.number === number) && version.questions.map((q) => <QuestionView rule={rule} version={version} question={q} context={context} />)}
      </div>
    </details>
  );
}

function openQuestionIn(versions: RuleVersion[], question: number): boolean {
  return versions.some((v) => v.questions.some((q) => q.id === question && !q.answeredAt));
}

function canMove(rule: Rule, kind: MoveKind, rolesIn: RolesIn): boolean {
  return hasAny(rolesIn(rule.product.prefix), rolesToMove(rule, kind)) && moveRefusal(rule, kind) === null;
}

// Whether the Rule, as it is now, has a form for this action and this person. questionOpen: for an answer, whether its
// question is open.
function allows(rule: Rule, action: FormAction, rolesIn: RolesIn, questionOpen = false, approvalLocked = false): boolean {
  const writes = rolesIn(rule.product.prefix).has("writes");
  const { place, pending } = rule;
  const approved = latestApproved(rule);
  const active = place === "active";
  switch (action) {
    case "question":
      return active;
    case "answer":
      return active && questionOpen && writes;
    case "withdraw":
      return active && pending !== null && approved !== null && writes;
    case "withdraw_approval":
      return active && approved !== null && rolesIn(rule.product.prefix).has("approves") && !approvalLocked;
    case "put_in_icebox":
    case "archive":
    case "unarchive":
    case "take_out_of_icebox":
      return canMove(rule, action, rolesIn);
  }
}

// Whether this person would approve the Rule if it were not marked, so the Approve button gives way to the one that
// removes the mark.
function blockedByMark({ place, pending, refinement }: Rule, roles: ReadonlySet<Role>): boolean {
  return place === "active" && pending !== null && refinement !== null && roles.has("approves");
}

// Every action on the Rule itself, and the way to the next one waiting; answering is next to each question.
function Actions({ rule, approvalLocked, endsTake, next, context }: { rule: Rule; approvalLocked: boolean; endsTake: Take | undefined; next: Rule | undefined; context: Context }) {
  const { id, place, pending } = rule;
  const approved = latestApproved(rule);
  const stays = rule.waiting ? "approved" : "in effect";
  const forms: { action: FormAction; name: string; label: string; send: string }[] = [
    { action: "question", name: "Ask", label: "Your question", send: "Ask" },
    { action: "withdraw", name: "Withdraw", label: `Why withdraw v${pending?.number}? v${approved?.number} stays ${stays}.`, send: "Withdraw change" },
    { action: "withdraw_approval", name: "Withdraw approval", label: approved ? withdrawApprovalLabel(rule, endsTake) : "", send: "Withdraw approval" },
    { action: "take_out_of_icebox", name: "Take out of the icebox", label: `Why take ${id} out of the icebox? It waits for approval again.`, send: "Take out of the icebox" },
    { action: "put_in_icebox", name: "Icebox", label: `Why put ${id} in the icebox? It stops waiting for approval, and you can take it out at any time.`, send: "Put in the icebox" },
    { action: "unarchive", name: "Unarchive", label: `Why unarchive ${id}? ${rule.waiting ? `v${rule.waiting.number} is approved again.` : approved ? `v${approved.number} is in effect again.` : "It waits for approval again."}`, send: "Unarchive" },
    { action: "archive", name: "Archive", label: `Why archive ${id}? ${approved ? "Nobody will build it" : "It stops waiting for approval"}, and you can unarchive it at any time.`, send: "Archive" },
  ];
  const approves = context.rolesIn(rule.product.prefix).has("approves");
  const questions = openQuestions(rule).length;
  const waitingHint = questions === 0 ? approves ? "Your approval puts this version in effect" : "Waits for a person with the Approves role" : questions === 1 ? "1 open question" : `${questions} open questions`;
  const blocked = blockedByMark(rule, context.rolesIn(rule.product.prefix));
  const waitsFor = place === "active" ? (context.preview?.waitsFor ?? []) : [];
  const hint = { active: pending && (blocked ? "Cannot be approved while marked for refinement" : approves && questions === 0 && waitsFor.length > 0 ? `Takes effect after ${waitsFor.join(", ")}` : waitingHint), icebox: "Worth it, but not now", archived: "Nobody wants it now" }[place];
  return (
    <div class="actions">
      {place === "active" && pending && approves && (blocked ? (
        <form method="post" action={`/rules/${id}/refinement`} class="refine">
          <HiddenFields fields={filterFields(context.filter)} />
          <button type="submit" class="button" name="marked" value="no" aria-label={`Remove refinement mark: ${id}`} aria-describedby="blocked">
            <Icon name="refine" />
            Remove refinement mark
          </button>
        </form>
      ) : (
        <form method="post" action={`/rules/${id}/approve`}>
          <Reviewed rule={rule} />
          <HiddenFields fields={filterFields(context.filter)} />
          <button type="submit" class="button main">
            {/* Read by an agent that drives the person's browser: approval is a person's decision. */}
            Approve {id} v{pending.number} <small>humans only</small>
          </button>
        </form>
      ))}
      {forms
        .filter(({ action }) => allows(rule, action, context.rolesIn, false, approvalLocked))
        .map((form) => (
          <TextAction rule={rule} context={context} about={id} {...form} />
        ))}
      {hint && <span id={blocked ? "blocked" : undefined} class={`hint ${questions === 0 && !blocked ? "optional" : ""}`}>{hint}</span>}
      {next && (
        <a class="button next" href={rulePath(next.id, context.filter)} aria-label={`Next Rule: ${next.id}`}>
          Next Rule
        </a>
      )}
    </div>
  );
}

// What happens, said before the person confirms.
function withdrawApprovalLabel(rule: Rule, take: Take | undefined): string {
  const { pending } = rule;
  const { number } = latestApproved(rule)!;
  const then = pending ? `v${pending.number} still waits, and v${number} stays in the history.` : `v${number} waits for approval again.`;
  return `Why withdraw the approval of v${number}? ${then}${take ? ` ${take.takenBy} stops building it.` : ""}`;
}

// An action that needs a text. It opens in place, without a script, and only one is open at a time.
function TextAction(props: {
  rule: Rule;
  action: FormAction;
  context: Context;
  // The question answered.
  question?: number;
  name: string;
  about: string;
  label: string;
  send: string;
  small?: boolean;
}) {
  const { rule, action, context, question, name, about, label, send, small } = props;
  const { refused } = context;
  const again = refused?.action === action && (question === undefined || refused.target === question) ? refused : undefined;
  const versions = currentVersions(rule);
  const chosen = versions.find((v) => v.number === again?.target) ?? versions[0]!;
  return (
    <details class="action" name="action" open={again !== undefined}>
      <summary class={`button ${small ? "small" : ""}`} aria-label={`${name}: ${about}`}>
        {name}
      </summary>
      <form class="fields" method="post" action={`/rules/${rule.id}/${action}`} data-question={question}>
        <HiddenFields fields={filterFields(context.filter)} />
        {action === "withdraw" && <Reviewed rule={rule} />}
        {question !== undefined && <input type="hidden" name="target" value={String(question)} />}
        {action === "question" && <input type="hidden" name="textSeen" value={questionSeen(rule)} />}
        {action === "archive" && <input type="hidden" name="textSeen" value={archiveSeen(rule)} />}
        {action === "withdraw_approval" && (
          <>
            <input type="hidden" name="target" value={String(latestApproved(rule)!.number)} />
            <input type="hidden" name="seen" value={approvalSeen(rule)} />
          </>
        )}
        {action === "question" &&
          (versions.length === 1 ? (
            <input type="hidden" name="target" value={String(chosen.number)} />
          ) : (
            <fieldset>
              <legend class="hidden-text">The version you ask about</legend>
              {versions.map((v) => (
                <label>
                  <input type="radio" name="target" value={String(v.number)} checked={v === chosen} required /> {v === rule.pending ? `About the change, v${v.number}` : `About v${v.number}, in effect`}
                </label>
              ))}
            </fieldset>
          ))}
        <label>
          {label}
          <textarea name="text" required>
            {again?.text}
          </textarea>
        </label>
        <div class="send">
          <button type="submit" class="button main" aria-label={`${send}: ${about}`}>
            {send}
          </button>
          <button type="button" class="button" data-cancel hidden>
            Cancel
          </button>
        </div>
      </form>
    </details>
  );
}

// What the person saw, so the server can refuse when the version changed meanwhile.
function Reviewed({ rule }: { rule: Rule }) {
  const { sentence, examples, reason, changeReason, approvalWithdrawals } = rule.pending!;
  const reviewed = { sentence, examples, reason, changeReason, approvalWithdrawals: approvalWithdrawals.map((w) => w.withdrawnAt), approved: latestApproved(rule)?.number ?? null, lastQuestion: lastQuestion(rule) };
  return <input type="hidden" name="reviewed" value={JSON.stringify(reviewed)} />;
}

// ids: the Rules the URL says were archived together.
export function archivedText(rules: Rule[], ids: string[]): string | undefined {
  const count = rules.filter((r) => r.place === "archived" && ids.includes(r.id)).length;
  if (count === 0) return undefined;
  return `${count === 1 ? "1 Rule is" : `${count} Rules are`} archived. You can unarchive each one at any time.`;
}

// What to say about an action the URL reports. The Rule may have changed since, so the text says what is true now,
// and nothing when the Rule shows no trace of the action.
export function outcomeText({ rule, versions }: RuleRecord, result: ActionResult): string | undefined {
  const { id, place, pending, waiting } = rule;
  const approved = latestApproved(rule);
  const stays = waiting ? "approved" : "in effect";
  const waitsFor = waiting && `v${waiting.number} is approved and waits for ${rule.waitingFor.join(", ")}. It takes effect by itself.`;
  const nowWaiting = pending && approved ? ` A change to it, v${pending.number}, waits for approval.` : "";
  const moved = (to: Rule["place"], text: string) => {
    if (!rule.moves.some((m) => m.to === to)) return undefined;
    return place === to ? text : `Your change to ${id} was saved, and someone moved it again since then.`;
  };
  switch (result) {
    case "pending-changed":
      return pending
        ? `Nothing was approved or withdrawn: ${id} changed after you opened it. Read it again below, then decide.`
        : `Nothing was approved or withdrawn: ${id} no longer has a version waiting for approval.`;
    case "question-asked":
      return pending ? `Nothing was approved: someone asked a question on ${id} after you opened it. Read the question below, then decide.` : undefined;
    case "approved":
      if (waitsFor) return `${id} ${waitsFor}${nowWaiting}`;
      return approved ? `${id} v${approved.number} is approved. Agents reading ${id} now get this version.${nowWaiting}` : undefined;
    case "nothing-to-approve":
      return approved && !pending ? `Nothing was approved now: ${id} has no version waiting for approval, and v${approved.number} is ${stays}.` : undefined;
    case "priority":
      return `${id} has ${priorityNames[rule.priority]} priority.`;
    case "marked":
      return rule.refinement ? `Nothing was approved: ${id} is marked for refinement. Remove the mark to approve it.` : undefined;
    case "refinement":
      return rule.refinement ? `${id} is marked for refinement.` : `${id} is not marked for refinement.`;
    case "withdraw":
      return approved && versions.some((v) => v.withdrawnAt) ? `The change to ${id} is withdrawn. v${approved.number} stays ${stays}.${nowWaiting}` : undefined;
    case "withdraw_approval": {
      const at = (v: RuleVersion) => (v.approvedAt === null ? (v.approvalWithdrawals.at(-1)?.withdrawnAt.getTime() ?? 0) : 0);
      const last = versions.filter((v) => at(v) > 0).sort((a, b) => at(a) - at(b)).at(-1);
      if (!last) return undefined;
      const inEffect = rule.approved ? ` Agents get v${rule.approved.number}.` : " No version is in effect.";
      const waits = pending ? ` v${pending.number} waits for approval.` : "";
      return `The approval of ${id} v${last.number} is withdrawn.${inEffect}${waits}`;
    }
    case "question":
      return versions.some((v) => v.questions.length > 0) ? `Your question is on ${id}. It does not block approval.` : undefined;
    case "answer":
      return versions.some((v) => v.questions.some((q) => q.answeredAt)) ? `Your answer is on ${id}.` : undefined;
    case "archive":
      return moved("archived", `${id} is archived. You can unarchive it at any time.`);
    case "put_in_icebox":
      return moved("icebox", `${id} is in the icebox. You can take it out at any time.`);
    case "unarchive":
    case "take_out_of_icebox":
      return moved("active", waitsFor ? `${id} ${waitsFor}${nowWaiting}` : approved ? `${id} v${approved.number} is in effect again.${nowWaiting}` : `${id} waits for approval again, with the same version and questions.`);
  }
}
