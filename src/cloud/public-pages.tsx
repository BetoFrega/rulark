import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import { normalizeRuleId } from "../core/rules";
import type { Instance } from "../entry/worker";
import { describeError, logToStderr } from "../log";
import { SinglePage, Time } from "../web/layout";
import { ChangedExamples, MarksView, Text } from "../web/rule-pages";
import { type PublicRule, type PublicVersion, readPublicRules, type Snapshot } from "./public-rules";
import { isFresh, type SnapshotCache } from "./snapshot-cache";

// A Rule's address names its product by the prefix of the id, and a prefix belongs to one product in the whole Rulark, so
// these addresses stay the same if more products become public.
const RULES_PATH = "/public/rules";
export const LIST_PATH = "/public/products/RULARK";

export function asksForPublicRules(request: Request): boolean {
  const { pathname } = new URL(request.url);
  return ["GET", "HEAD"].includes(request.method) && pathname.startsWith("/public/");
}

// Nobody signs in here, so these pages take nothing from the request but the address of a Rule.
export async function publicResponse(request: Request, instance: Instance, cache: SnapshotCache): Promise<Response> {
  if (!(await instance.limit(request, "public:"))) return page(429, <Message title="Too many requests" message="Too many requests. Try again in a minute." />, { "retry-after": "60" });
  const now = new Date();
  // A cache that fails is a miss: the Rules can still be read from the database.
  const cacheFailed = (error: unknown) => void logToStderr("public_rules.cache_failed", { error: describeError(error) });
  const cached = await cache.get().catch(cacheFailed);
  let snapshot: Snapshot;
  if (cached && isFresh(cached, now)) snapshot = cached;
  else {
    try {
      snapshot = await instance.withDb((db, encryption) => readPublicRules(db, encryption, now));
    } catch (error) {
      logToStderr("public_rules.failed", { error: describeError(error) });
      return page(503, <Message title="The Rules are unavailable" message="Rulark could not read them just now. Try again in a few minutes." />, { "retry-after": "300" });
    }
    await cache.put(snapshot).catch(cacheFailed);
  }
  const { pathname } = new URL(request.url);
  if (pathname === LIST_PATH) return page(200, <List snapshot={snapshot} />);
  const id = pathname.startsWith(`${RULES_PATH}/`) ? ruleId(pathname.slice(RULES_PATH.length + 1)) : undefined;
  const at = snapshot.rules.findIndex((r) => r.id === id);
  // The same page for every address without a public Rule, whether or not a Rule is there.
  if (at === -1) return page(404, <Message title="Rule not found" message="There is no public Rule at this address." />);
  return page(200, <RulePage rule={snapshot.rules[at]!} next={snapshot.rules[at + 1]} readAt={snapshot.readAt} />);
}

function ruleId(typed: string): string | undefined {
  try {
    return normalizeRuleId(typed);
  } catch {
    return undefined;
  }
}

// Not stored by the browser, so that a page it shows is as old as the page says (RULARK-210).
function page(status: number, body: { toString(): string | Promise<string> }, headers: Record<string, string> = {}): Response {
  return new Response(String(body), { status, headers: { "content-type": "text/html; charset=UTF-8", "cache-control": "no-store", ...headers } });
}

const style = `.page { max-width: 760px; padding-top: 32px; gap: 20px; }
.page .rules { list-style: none; padding: 0; display: grid; gap: 4px; }
.page .rules .row { padding: 8px 0; }
.page .rules .marks { margin-top: -6px; }
.page .marks > span { display: inline-flex; align-items: center; gap: 4px; }
.page .marks > span.outdated { color: var(--soft); }
.page .version { padding-left: 0; }
.page h2 { margin-top: 12px; }
.page :is(.filters, .examples, .history > ul) { padding: 0; }
.page .statement { font-size: 20px; line-height: 1.45; }`;

function Public({ title, heading, children }: { title: string; heading?: Child; children: Child }) {
  return (
    <SinglePage title={title} heading={heading} brand="Rulark alpha: home">
      <style>{raw(style)}</style>
      {children}
    </SinglePage>
  );
}

function Message({ title, message }: { title: string; message: string }) {
  return (
    <Public title={title}>
      <p>{message}</p>
      <p>
        <a href={LIST_PATH}>All public Rules</a> · <a href="/sign-in">Sign in</a>
      </p>
    </Public>
  );
}

function ReadAt({ at }: { at: string }) {
  return (
    <p class="soft">
      Read from Rulark on <Time at={new Date(at)} />, and at most an hour old when this page loaded. <a href="/sign-in">Sign in</a>
    </p>
  );
}

function List({ snapshot: { rules, readAt } }: { snapshot: Snapshot }) {
  const areas = [...Map.groupBy(rules, (r) => r.area)];
  return (
    <Public title="The Rules of Rulark">
      <p>
        Rulark is built from its own Rules. {rules.length === 1 ? "This is the only approved one" : `These are the ${rules.length} approved ones`}, read only. Changes that wait for approval are not shown.
      </p>
      {rules.some((r) => Object.values(r.marks).some(Boolean)) && (
        <p class="soft">
          Merged: a pull request merged into main implements the version. Deployed: production runs it. Tested: its tests passed on main. Outdated: a newer version is approved.
        </p>
      )}
      {areas.length > 1 && (
        <nav aria-label="Areas">
          <ul class="filters">
            {areas.map(([area], i) => (
              <li>
                <a href={`#area-${i}`}>{area}</a>
              </li>
            ))}
          </ul>
        </nav>
      )}
      {areas.map(([area, inArea], i) => (
        <section aria-labelledby={`area-${i}`}>
          <h2 id={`area-${i}`}>{area}</h2>
          <ul class="rules">
            {inArea.map((r) => (
              <li>
                <a class="row" href={`${RULES_PATH}/${r.id}`}>
                  <span class="id">{r.id}</span> <span class="sentence">{r.versions[0].sentence}</span>
                </a>
                <MarksView rule={r} />
              </li>
            ))}
          </ul>
        </section>
      ))}
      <ReadAt at={readAt} />
    </Public>
  );
}

function RulePage({ rule, next, readAt }: { rule: PublicRule; next: PublicRule | undefined; readAt: string }) {
  const [current, ...earlier] = rule.versions;
  return (
    <Public title={`${rule.id}: ${current.sentence}`} heading={rule.id}>
      <p>
        <a href={LIST_PATH}>All public Rules</a>
      </p>
      <p class="meta">
        <span>{rule.area}</span> <Approval version={current} />
      </p>
      <MarksView rule={rule} />
      <p class="statement">{current.sentence}</p>
      <Examples examples={current.examples} />
      {earlier.length > 0 && (
        <section class="history" aria-labelledby="history">
          <h2 class="label" id="history">
            What changed
          </h2>
          <ul>
            {rule.versions.slice(0, -1).map((version, i) => (
              <li>
                <Change from={rule.versions[i + 1]!} to={version} />
              </li>
            ))}
          </ul>
        </section>
      )}
      {next && (
        <p>
          <a class="button" href={`${RULES_PATH}/${next.id}`} aria-label={`Next Rule: ${next.id}`}>
            Next Rule
          </a>
        </p>
      )}
      <ReadAt at={readAt} />
    </Public>
  );
}

function Approval({ version: { number, approvedAt, approvedBy } }: { version: PublicVersion }) {
  return (
    <span>
      v{number} approved {approvedBy && `by ${approvedBy} `}on <Time at={new Date(approvedAt)} />
    </span>
  );
}

function Examples({ examples }: { examples: string[] }) {
  if (examples.length === 0) return null;
  return (
    <div>
      <h2 class="label">Examples</h2>
      <ul class="examples">
        {examples.map((e) => (
          <li>{e}</li>
        ))}
      </ul>
    </div>
  );
}

// What one approved version changed in the one approved before it.
function Change({ from, to }: { from: PublicVersion; to: PublicVersion }) {
  return (
    <details>
      <summary class="entry">
        <span>
          From v{from.number} to <Approval version={to} />
        </span>
      </summary>
      <div class="version">
        <p>
          <Text text={to.sentence} change={from.sentence === to.sentence ? null : { from: from.sentence, to: to.sentence }} />
        </p>
        <ChangedExamples from={from.examples} to={to.examples} />
      </div>
    </details>
  );
}
