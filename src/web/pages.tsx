import type { Child } from "hono/jsx";
import { untakenRange } from "../core/deltas";
import { type Delta, delta, type HistoryEntry, type Move, type Question, type Rule, type RuleVersion, sameList, type Take } from "../core/rules";

const css = `
body { font: 16px/1.5 system-ui, sans-serif; overflow-wrap: anywhere; color: #1a1a1a; background: #fff; margin: 0 auto; max-width: 48rem; padding: 1rem; }
a { color: #0b4fb3; }
:focus-visible { outline: 3px solid #0b4fb3; outline-offset: 2px; }
.wide { max-width: 76rem; }
nav { display: flex; flex-wrap: wrap; gap: 0.5rem 1.5rem; }
.card, .row { border-top: 1px solid #c4c4c4; padding: 0.75rem 0; }
h4 { margin: 0; }
.sentence { font-size: 1.125rem; margin: 0.5rem 0; }
.label { font-weight: 600; margin: 0; }
.columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr)); gap: 0 2rem; }
.columns ul, .columns p:not(.label) { margin: 0.25rem 0 1rem; }
.id { white-space: nowrap; }
summary { cursor: pointer; margin-bottom: 0.25rem; }
.status { font-weight: 600; white-space: nowrap; }
/* The scroll margin keeps what follows the message in view when the message takes focus. */
.message { border: 2px solid #1a1a1a; padding: 0.75rem; margin: 1rem 0; scroll-margin-bottom: max(0px, 100vh - 14rem); }
/* The second click of a double click must not press the Approve button that takes the place of the first. */
.just-acted button { animation: arm 0.6s; }
@keyframes arm { 0%, 99% { pointer-events: none; } }
del, ins { text-decoration: none; color: #1a1a1a; padding: 0 0.25rem; }
del { background: #fde2e2; }
ins { background: #d9f2df; }
del span, ins span { font-weight: 600; }
button { font: inherit; padding: 0.5rem 1rem; border: 2px solid #0b4fb3; background: #0b4fb3; color: #fff; border-radius: 4px; cursor: pointer; }
button.secondary { background: #fff; color: #0b4fb3; }
.actions { display: flex; flex-wrap: wrap; align-items: flex-start; gap: 0.5rem; margin: 0.75rem 0; }
.action summary { padding: 0.5rem 1rem; border: 2px solid #0b4fb3; color: #0b4fb3; border-radius: 4px; margin: 0; list-style: none; width: fit-content; }
.action summary::-webkit-details-marker { display: none; }
.action[open] { flex-basis: 100%; }
.action[open] summary { background: #e7effb; }
.action form { max-width: 48rem; margin: 0.5rem 0; }
.action label { display: block; font-weight: 600; }
textarea { font: inherit; font-weight: normal; display: block; box-sizing: border-box; width: 100%; min-height: 5rem; margin: 0.25rem 0 0.5rem; border: 1px solid #555; border-radius: 4px; padding: 0.5rem; }
.question { background: #eef3fb; padding: 0.5rem 0.75rem; margin: 0.5rem 0; }
.question p { margin: 0; }
.question .actions { margin: 0.5rem 0 0; }
.note { margin: 0.25rem 0; }
`;

function Layout({ title, wide, children }: { title: string; wide?: boolean; children: Child }) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title} · Rulark</title>
        <style>{css}</style>
      </head>
      <body class={wide ? "wide" : undefined}>
        <header>
          <a href="/">Rulark: all Rules</a>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}

const statusText = { pending: "Pending", approved: "Approved" } as const;

const placeText = { icebox: "In the icebox", archived: "Archived" } as const;

// result: the outcome of a form sent from this list, for the Rule it names.
export function RuleListPage({ rules, result }: { rules: Rule[]; result?: { ruleId: string; outcome: ActionResult } }) {
  const active = rules.filter((r) => r.place === "active");
  const waiting = active.filter((r) => r.pending);
  const inEffect = active.filter((r) => !r.pending);
  const icebox = rules.filter((r) => r.place === "icebox");
  const archived = rules.filter((r) => r.place === "archived");
  const acted = rules.findIndex((r) => r.id === result?.ruleId);
  const message = result && acted >= 0 ? outcomeMessage(rules[acted]!, result.outcome) : undefined;
  // The message goes right above the Rule it is about while there is more to do on it there, or else above the
  // next Rule to review.
  const stays = result?.outcome === "question" || result?.outcome === "answer";
  const next = message ? (stays ? rules[acted] : (rules.slice(acted).find((r) => waiting.includes(r)) ?? waiting[0])) : undefined;
  const outcomeAbove = (r: Rule) => message && r === next && <Outcome message={message} />;
  return (
    <Layout title="Rules" wide>
      <h1>Rules</h1>
      {rules.length === 0 ? (
        <p>No Rules yet. Ask your agent to create one through Rulark's MCP server.</p>
      ) : (
        <>
          <nav aria-label="Rules by status">
            <a href="#waiting">Waiting for approval ({waiting.length})</a> <a href="#approved">Approved ({inEffect.length})</a>{" "}
            <a href="#icebox">Icebox ({icebox.length})</a> <a href="#archived">Archived ({archived.length})</a>
          </nav>
          {message && !next && <Outcome message={message} />}
          <section aria-labelledby="waiting" class={message && "just-acted"}>
            <h2 id="waiting">Waiting for approval ({waiting.length})</h2>
            {waiting.length === 0 ? <p>No Rule is waiting for approval.</p> : <p>After you approve a version, agents reading the Rule through MCP get it.</p>}
            <ByArea rules={waiting}>
              {(r) => (
                <>
                  {outcomeAbove(r)}
                  <PendingCard rule={r} pending={r.pending!} />
                </>
              )}
            </ByArea>
          </section>
          <section aria-labelledby="approved">
            <h2 id="approved">Approved ({inEffect.length})</h2>
            {inEffect.length === 0 && <p>No Rule is approved without a pending change.</p>}
            <ByArea rules={inEffect}>
              {(r) => (
                <>
                  {outcomeAbove(r)}
                  <ApprovedRow rule={r} approved={r.approved!} open={r === next} />
                </>
              )}
            </ByArea>
          </section>
          <section aria-labelledby="icebox">
            <h2 id="icebox">Icebox ({icebox.length})</h2>
            {icebox.length === 0 ? <p>No Rule is in the icebox.</p> : <p>Rules that may be worth it, but are not a priority now.</p>}
            <ByArea rules={icebox}>{(r) => <SetAsideRow rule={r} pending={r.pending!} />}</ByArea>
          </section>
          <section aria-labelledby="archived">
            <h2 id="archived">Archived ({archived.length})</h2>
            {archived.length === 0 ? <p>No Rule is archived.</p> : <p>Rules nobody wants now. You can bring them back.</p>}
            <ByArea rules={archived}>{(r) => <SetAsideRow rule={r} pending={r.pending!} />}</ByArea>
          </section>
        </>
      )}
    </Layout>
  );
}

function ByArea({ rules, children }: { rules: Rule[]; children: (rule: Rule) => Child }) {
  return (
    <>
      {[...Map.groupBy(rules, (r) => r.area)].map(([area, inArea]) => (
        <>
          <h3>Area: {area}</h3>
          {inArea.map(children)}
        </>
      ))}
    </>
  );
}

function PendingCard({ rule, pending }: { rule: Rule; pending: RuleVersion }) {
  const { approved } = rule;
  return (
    <article class="card" aria-labelledby={rule.id}>
      <h4 id={rule.id}>
        <a href={`/rules/${rule.id}`}>{rule.id}</a> v{pending.number}, {approved ? `change to the approved v${approved.number}` : "new Rule"}
      </h4>
      {approved ? (
        <>
          <ChangeReason version={pending} />
          <DeltaView delta={delta(approved, pending)} to={pending} />
        </>
      ) : (
        <>
          <p class="sentence">{pending.sentence}</p>
          <Details version={pending} />
        </>
      )}
      <Questions rule={rule} version={pending} from="list" />
      {approved && (
        <>
          <Questions rule={rule} version={approved} from="list" />
          <p>
            <DeltaHolder rule={rule} />
          </p>
        </>
      )}
      <Actions rule={rule} from="list" />
    </article>
  );
}

function ApprovedRow({ rule, approved, open }: { rule: Rule; approved: RuleVersion; open: boolean }) {
  const openQuestions = approved.questions.filter((q) => !q.answeredAt).length;
  return (
    <details class="row" open={open}>
      <summary>
        <strong class="id">{rule.id}</strong> {approved.sentence}
        {openQuestions > 0 && <strong> ({openQuestions === 1 ? "1 open question" : `${openQuestions} open questions`})</strong>}
      </summary>
      <Details version={approved} />
      <Questions rule={rule} version={approved} from="list" />
      <p>
        v{approved.number}, approved by {approved.approvedBy ?? "unknown"} on <Time at={approved.approvedAt} />. <DeltaHolder rule={rule} />{" "}
        <a href={`/rules/${rule.id}`}>History of {rule.id}</a>
      </p>
      <Actions rule={rule} from="list" />
    </details>
  );
}

// A Rule in the icebox or archived.
function SetAsideRow({ rule, pending }: { rule: Rule; pending: RuleVersion }) {
  return (
    <details class="row">
      <summary>
        <strong class="id">{rule.id}</strong> {pending.sentence} (<MoveText move={rule.moves.at(-1)!} />)
      </summary>
      <Details version={pending} />
      <Questions rule={rule} version={pending} from="list" />
      <p>
        <a href={`/rules/${rule.id}`}>History of {rule.id}</a>
      </p>
      <Actions rule={rule} from="list" />
    </details>
  );
}

function Details({ version }: { version: RuleVersion }) {
  return (
    <div class="columns">
      {version.examples.length > 0 && (
        <div>
          <p class="label">Examples</p>
          <ul>
            {version.examples.map((e) => (
              <li>{e}</li>
            ))}
          </ul>
        </div>
      )}
      {version.reason && (
        <div>
          <p class="label">Reason</p>
          <p>{version.reason}</p>
        </div>
      )}
    </div>
  );
}

function ChangeReason({ version }: { version: RuleVersion }) {
  return version.changeReason ? (
    <p class="note">
      <strong>Reason for the change:</strong> {version.changeReason}
    </p>
  ) : null;
}

function MoveText({ move }: { move: Move }) {
  const verb = { icebox: "Put in the icebox", archived: "Archived", active: "Brought back" }[move.to];
  return (
    <>
      {verb} by {move.movedBy} on <Time at={move.movedAt} />: {move.reason}
    </>
  );
}

function deltaRange({ from, to }: { from: number | null; to: number }): string {
  return from === null ? `the Delta up to v${to}` : `the Delta from v${from} to v${to}`;
}

// Who has the Delta that ends at the approved version.
function DeltaHolder({ rule }: { rule: Rule }) {
  const untaken = untakenRange(rule);
  if (untaken) return <>Nobody took {deltaRange(untaken)}.</>;
  const take = rule.takes.findLast((t) => !t.releasedAt)!;
  return (
    <>
      {take.takenBy} took {deltaRange({ from: take.fromVersion, to: take.toVersion })} on <Time at={take.takenAt} />.
    </>
  );
}

// from="list" brings the person back to the list after the action instead of to the Rule page.
type From = "list" | undefined;

function Questions({ rule, version, from }: { rule: Rule; version: RuleVersion; from?: From }) {
  return (
    <>
      {version.questions.map((q) => (
        <QuestionView rule={rule} version={version} question={q} from={from} />
      ))}
    </>
  );
}

function QuestionView({ rule, version, question, from }: { rule: Rule; version: RuleVersion; question: Question; from: From }) {
  const { id, reason, askedBy, askedAt, answer, answeredBy, answeredAt } = question;
  return (
    <div class="question">
      <p>
        <strong>
          {answeredAt ? "Answered" : "Open"} question on v{version.number}:
        </strong>{" "}
        {reason}
      </p>
      <p>
        Asked by {askedBy} on <Time at={askedAt} />.
      </p>
      {answeredAt ? (
        <p>
          <strong>Answer:</strong> {answer} (by {answeredBy} on <Time at={answeredAt} />)
        </p>
      ) : (
        rule.place === "active" && (
          <div class="actions">
            <TextAction rule={rule} action="answer" from={from} target={id} name="Answer" about={`${rule.id} v${version.number}: ${reason}`} label="Your answer" />
          </div>
        )
      )}
    </div>
  );
}

// Every action the Rule allows where it is now. Answering is next to each question.
function Actions({ rule, from }: { rule: Rule; from?: From }) {
  const { id, place, pending, approved } = rule;
  const archive = <TextAction rule={rule} action="archive" from={from} name="Archive" about={id} label={`Why archive ${id}?`} />;
  const setAside = {
    icebox: (
      <>
        <TextAction rule={rule} action="take_out_of_icebox" from={from} name="Take out of the icebox" about={id} label={`Why take ${id} out of the icebox?`} />
        {archive}
      </>
    ),
    archived: <TextAction rule={rule} action="unarchive" from={from} name="Unarchive" about={id} label={`Why unarchive ${id}?`} />,
  };
  return (
    <div class="actions">
      {place !== "active" ? (
        setAside[place]
      ) : (
        <>
          {pending && <ApproveForm rule={rule} pending={pending} from={from} />}
          {[pending, approved].map(
            (v) =>
              v && (
                <TextAction rule={rule} action="question" from={from} target={v.number} name={`Ask about v${v.number}`} about={id} label={`Your question about ${id} v${v.number}`} />
              ),
          )}
          {pending && approved && (
            <TextAction rule={rule} action="withdraw" from={from} name={`Withdraw v${pending.number}`} about={id} label={`Why withdraw ${id} v${pending.number}?`} />
          )}
          {!approved && (
            <>
              <TextAction rule={rule} action="put_in_icebox" from={from} name="Put in the icebox" about={id} label={`Why put ${id} in the icebox?`} />
              {archive}
            </>
          )}
        </>
      )}
    </div>
  );
}

// An action that needs a text: it opens in place, without a script. name and about together are its accessible name.
function TextAction(props: { rule: Rule; action: FormAction; from: From; target?: number; name: string; about: string; label: string }) {
  const { rule, action, from, target, name, about, label } = props;
  return (
    <details class="action">
      <summary aria-label={`${name}, ${about}`}>{name}</summary>
      <form method="post" action={`/rules/${rule.id}/${action}`}>
        {from && <input type="hidden" name="from" value={from} />}
        {action === "withdraw" && <Reviewed version={rule.pending!} />}
        {target !== undefined && <input type="hidden" name="target" value={String(target)} />}
        <label>
          {label}
          <textarea name="text" required />
        </label>
        <button type="submit" aria-label={`Save: ${name}, ${about}`}>
          Save
        </button>
      </form>
    </details>
  );
}

// What the person saw, so the server can refuse when the version changed meanwhile.
function Reviewed({ version: { sentence, examples, reason, changeReason } }: { version: RuleVersion }) {
  return <input type="hidden" name="reviewed" value={JSON.stringify({ sentence, examples, reason, changeReason })} />;
}

function ApproveForm({ rule, pending, from }: { rule: Rule; pending: RuleVersion; from: From }) {
  return (
    <form method="post" action={`/rules/${rule.id}/approve`}>
      <Reviewed version={pending} />
      {from && <input type="hidden" name="from" value={from} />}
      <button type="submit">
        Approve {rule.id} v{pending.number}
      </button>
    </form>
  );
}

// Focus moves here after an action, so the outcome is read out and the next step is in reach.
function Outcome({ message }: { message: string }) {
  return (
    <div class="message" role="status" tabindex={-1} autofocus>
      {message}
    </div>
  );
}

// level is the heading level of Examples and Reason, one below the heading the version sits under.
function Version({ version, level }: { version: RuleVersion; level: 3 | 4 }) {
  const H = level === 3 ? "h3" : "h4";
  return (
    <>
      <p>{version.sentence}</p>
      {version.examples.length > 0 && (
        <>
          <H>Examples</H>
          <ul>
            {version.examples.map((e) => (
              <li>{e}</li>
            ))}
          </ul>
        </>
      )}
      {version.reason && (
        <>
          <H>Reason</H>
          <p>{version.reason}</p>
        </>
      )}
    </>
  );
}

const formActionNames = ["withdraw", "question", "answer", "archive", "unarchive", "put_in_icebox", "take_out_of_icebox"] as const;
export type FormAction = (typeof formActionNames)[number];

export const actionResults = ["approved", "nothing-to-approve", "pending-changed", ...formActionNames] as const;
export type ActionResult = (typeof actionResults)[number];

// The result comes from the URL, so a message shows only while the Rule's state still matches it.
function outcomeMessage(rule: Rule, result: ActionResult): string | undefined {
  const { id, place, pending, approved } = rule;
  const questions = [pending, approved].flatMap((v) => v?.questions ?? []);
  const inEffect = approved && !pending;
  switch (result) {
    case "pending-changed":
      return pending
        ? `Nothing was approved or withdrawn, because Rulark could not confirm that the pending change to ${id} is the one you reviewed. It may have been replaced after you opened the page. Review the change below, then approve or withdraw it.`
        : undefined;
    case "approved":
      return inEffect ? `${id} v${approved.number} is approved. Agents reading ${id} through MCP now get this version.` : undefined;
    case "nothing-to-approve":
      return inEffect ? `${id} v${approved.number} is already approved, so there was nothing left to approve.` : undefined;
    case "withdraw":
      return inEffect ? `The pending change to ${id} is withdrawn. v${approved.number} stays in effect.` : undefined;
    case "question":
      return questions.some((q) => !q.answeredAt) ? `Your question is on ${id}. The Rule keeps its status.` : undefined;
    case "answer":
      return `Your answer is on ${id}.`;
    case "archive":
      return place === "archived" ? `${id} is archived. You can unarchive it at any time.` : undefined;
    case "put_in_icebox":
      return place === "icebox" ? `${id} is in the icebox. You can take it out at any time.` : undefined;
    case "unarchive":
    case "take_out_of_icebox":
      return place === "active" && pending ? `${id} is waiting for approval again, with the same version and questions.` : undefined;
  }
}

function TakeText({ take }: { take: Take }) {
  return (
    <>
      {take.takenBy} took {deltaRange({ from: take.fromVersion, to: take.toVersion })} on <Time at={take.takenAt} />.
      {take.releasedAt && (
        <>
          {" "}
          {take.releasedBy} released it on <Time at={take.releasedAt} />: {take.releaseReason}
        </>
      )}
    </>
  );
}

function VersionOutcome({ version }: { version: RuleVersion }) {
  if (version.withdrawnAt) {
    return (
      <p>
        Withdrawn by {version.withdrawnBy ?? "unknown"} on <Time at={version.withdrawnAt} />; it never took effect.
        {version.withdrawnReason && ` Reason: ${version.withdrawnReason}`}
      </p>
    );
  }
  if (version.replacedAt) {
    return (
      <p>
        Replaced by v{version.number + 1} on <Time at={version.replacedAt} />, after a question; it never took effect.
      </p>
    );
  }
  return (
    <p>
      Approved by {version.approvedBy ?? "unknown"} on <Time at={version.approvedAt} />
    </p>
  );
}

export function RulePage({ rule, history, result }: { rule: Rule; history: HistoryEntry[]; result?: ActionResult }) {
  const { place, pending, approved } = rule;
  const message = result && outcomeMessage(rule, result);
  const untaken = untakenRange(rule);
  return (
    <Layout title={rule.id}>
      <h1>{rule.id}</h1>
      <p>
        Area: {rule.area} · Status: <span class="status">{statusText[rule.status]}</span>
        {place !== "active" && (
          <>
            {" "}
            · <span class="status">{placeText[place]}</span>
          </>
        )}
      </p>
      {message && <Outcome message={message} />}
      {pending ? (
        <section aria-labelledby="pending">
          <h2 id="pending">{approved ? `Pending change (v${pending.number})` : `Pending version (v${pending.number})`}</h2>
          {approved ? (
            <>
              <p>Compared with the approved v{approved.number}, which stays in effect until this change is approved:</p>
              <ChangeReason version={pending} />
              <DeltaView delta={delta(approved, pending)} to={pending} />
            </>
          ) : (
            <Version version={pending} level={3} />
          )}
          <Questions rule={rule} version={pending} />
        </section>
      ) : (
        <p>No pending version.</p>
      )}
      <div class={message && "just-acted"}>
        <Actions rule={rule} />
      </div>
      {(untaken || rule.takes.length > 0) && (
        <section aria-labelledby="deltas">
          <h2 id="deltas">Who took its Deltas</h2>
          <ul>
            {untaken && <li>Nobody took {deltaRange(untaken)}.</li>}
            {rule.takes.toReversed().map((t) => (
              <li>
                <TakeText take={t} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {rule.moves.length > 0 && (
        <section aria-labelledby="moves">
          <h2 id="moves">Icebox and archive</h2>
          <ul>
            {rule.moves.toReversed().map((m) => (
              <li>
                <MoveText move={m} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {history.length > 0 && (
        <section aria-labelledby="history">
          <h2 id="history">History</h2>
          {history.map(({ version, comparedWith, delta: changes }) => (
            <article aria-labelledby={`v${version.number}`}>
              <h3 id={`v${version.number}`}>
                v{version.number}
                {version.withdrawnAt && " (withdrawn)"}
                {version.replacedAt && " (replaced)"}
              </h3>
              <VersionOutcome version={version} />
              <Version version={version} level={4} />
              <Questions rule={rule} version={version} />
              {changes && (
                <>
                  <h4>Changes from v{comparedWith}</h4>
                  <ChangeReason version={version} />
                  <DeltaView delta={changes} />
                </>
              )}
            </article>
          ))}
        </section>
      )}
    </Layout>
  );
}

function Time({ at }: { at: Date | null }) {
  return <time datetime={at?.toISOString()}>{at?.toISOString().slice(0, 16).replace("T", " ")} UTC</time>;
}

// Items of a that are not in b, counting duplicates; the last copies count as the extra ones.
function minus(a: string[], b: string[]): string[] {
  const extra = [...a];
  for (const e of b) {
    const i = extra.lastIndexOf(e);
    if (i >= 0) extra.splice(i, 1);
  }
  return extra;
}

// The whole list in its own order. As in minus, the last copies of a repeated example are the added ones.
function markAdded(list: string[], fresh: string[], added: (t: string) => Child, kept: (t: string) => Child): Child[] {
  const left = [...fresh];
  return list.reduceRight<Child[]>((marked, e) => {
    const i = left.indexOf(e);
    if (i >= 0) left.splice(i, 1);
    return [i >= 0 ? added(e) : kept(e), ...marked];
  }, []);
}

// Examples added or removed show one by one. When that does not explain the new list (a reorder), the new
// order follows in full, since the order is part of the version (ADR 0002).
function exampleChanges(examples: Delta["examples"], removed: (t: string) => Child, added: (t: string) => Child, kept?: (t: string) => Child): Child[] {
  if (!examples) return [];
  const gone = minus(examples.from, examples.to);
  const fresh = minus(examples.to, examples.from);
  const items = [...gone.map(removed), ...fresh.map(added)];
  if (sameList(minus(examples.from, gone), minus(examples.to, fresh))) {
    return kept ? [...gone.map(removed), ...markAdded(examples.to, fresh, added, kept)] : items;
  }
  return [
    ...items,
    <li>
      New order:
      <ol>
        {examples.to.map((e) => (
          <li>{e}</li>
        ))}
      </ol>
    </li>,
  ];
}

// Removals and additions are marked with text as well as color (ACCESSIBILITY.md §4).
// With to, the version the Delta leads to, the text that did not change shows too, so the reviewer reads it whole.
function DeltaView({ delta, to }: { delta: Delta; to?: RuleVersion }) {
  const removed = (text: string) => (
    <li>
      <del>
        <span>Removed: </span>
        {text}
      </del>
    </li>
  );
  const added = (text: string) => (
    <li>
      <ins>
        <span>Added: </span>
        {text}
      </ins>
    </li>
  );
  const kept = (text: string) => <li>{text}</li>;
  const field = (label: string, items: Child[], unchanged: string[]) =>
    items.length === 0 ? (
      <>
        <p>{label}: unchanged.</p>
        {unchanged.length > 0 && <ul>{unchanged.map(kept)}</ul>}
      </>
    ) : (
      <>
        <p>{label}:</p>
        <ul>{items}</ul>
      </>
    );
  return (
    <>
      {field("Sentence", delta.sentence ? [removed(delta.sentence.from), added(delta.sentence.to)] : [], to ? [to.sentence] : [])}
      {field("Examples", exampleChanges(delta.examples, removed, added, to && kept), to?.examples ?? [])}
      {field("Reason", delta.reason ? [delta.reason.from && removed(delta.reason.from), delta.reason.to && added(delta.reason.to)].filter(Boolean) : [], to?.reason ? [to.reason] : [])}
    </>
  );
}

export function MessagePage({ title, message, ruleId }: { title: string; message: string; ruleId?: string }) {
  return (
    <Layout title={title}>
      <h1>{title}</h1>
      <p>{message}</p>
      {ruleId && (
        <p>
          <a href={`/rules/${ruleId}`}>Go to {ruleId}</a>
        </p>
      )}
      <p>
        <a href="/">Go to the list of all Rules</a>
      </p>
    </Layout>
  );
}

// oauthQuery is the signed authorization request an MCP client started, carried through sign-in (ADR 0003).
export function SignInPage({ oauthQuery, failed }: { oauthQuery: string | undefined; failed: boolean }) {
  return (
    <Layout title="Sign in">
      <h1>Sign in to Rulark</h1>
      {failed && (
        <div class="message" role="alert">
          Sign-in with GitHub did not complete. Try again.
        </div>
      )}
      <p>This Rulark lets in only the GitHub accounts on its allowlist.</p>
      <form method="post" action="/sign-in/github">
        {oauthQuery && <input type="hidden" name="oauth_query" value={oauthQuery} />}
        <button type="submit">Sign in with GitHub</button>
      </form>
    </Layout>
  );
}

export function NotAllowedPage() {
  return (
    <Layout title="Not allowed">
      <h1>This GitHub account cannot use this Rulark</h1>
      <p>
        Your GitHub account is not on this Rulark's allowlist, so Rulark did not let you in. Ask its maintainer to add your account, then sign
        in again.
      </p>
      <p>
        <a href="/sign-in">Go to sign-in</a>
      </p>
    </Layout>
  );
}

export function ConsentPage({ clientName, redirectHost, login, oauthQuery }: { clientName: string; redirectHost: string; login: string; oauthQuery: string }) {
  return (
    <Layout title="Allow access">
      <h1>Allow {clientName} to use Rulark?</h1>
      <p>
        {clientName} asks to use Rulark's MCP tools as {login}: read Rules, create them, propose or withdraw changes, ask and answer questions, set Rules aside, and take or release Deltas. It cannot approve a Rule.
      </p>
      <p>After you answer, Rulark sends you back to {redirectHost}.</p>
      <form method="post" action="/consent">
        <input type="hidden" name="oauth_query" value={oauthQuery} />
        <button type="submit" name="accept" value="true">
          Allow {clientName}
        </button>{" "}
        <button type="submit" name="accept" value="false" class="secondary">
          Deny {clientName}
        </button>
      </form>
    </Layout>
  );
}
