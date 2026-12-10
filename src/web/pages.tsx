import type { Child } from "hono/jsx";
import { type ApprovedVersion, type Delta, delta, type Rule, type RuleSummary, type RuleVersion } from "../core/rules";

const css = `
body { font: 16px/1.5 system-ui, sans-serif; overflow-wrap: anywhere; color: #1a1a1a; background: #fff; margin: 0 auto; max-width: 48rem; padding: 1rem; }
a { color: #0b4fb3; }
:focus-visible { outline: 3px solid #0b4fb3; outline-offset: 2px; }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; vertical-align: top; padding: 0.5rem; border-bottom: 1px solid #c4c4c4; }
.status { font-weight: 600; white-space: nowrap; }
.message { border: 2px solid #1a1a1a; padding: 0.75rem; margin: 1rem 0; }
del, ins { text-decoration: none; color: #1a1a1a; padding: 0 0.25rem; }
del { background: #fde2e2; }
ins { background: #d9f2df; }
del span, ins span { font-weight: 600; }
button { font: inherit; padding: 0.5rem 1rem; border: 2px solid #0b4fb3; background: #0b4fb3; color: #fff; border-radius: 4px; cursor: pointer; }
`;

function Layout({ title, children }: { title: string; children: Child }) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title} · Rulark</title>
        <style>{css}</style>
      </head>
      <body>
        <header>
          <a href="/">Rulark: all Rules</a>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}

const statusText = { pending: "Pending", approved: "Approved" } as const;

export function RuleListPage({ rules }: { rules: RuleSummary[] }) {
  const areas = [...new Set(rules.map((r) => r.area))].sort();
  return (
    <Layout title="Rules">
      <h1>Rules</h1>
      {rules.length === 0 ? (
        <p>No Rules yet. Ask your agent to create one through Rulark's MCP server.</p>
      ) : (
        // Area is free text, so element ids use the Area's position, not its name.
        areas.map((area, i) => (
          <section aria-labelledby={`area-${i}`}>
            <h2 id={`area-${i}`}>{area}</h2>
            <table>
              <thead>
                <tr>
                  <th scope="col">Rule</th>
                  <th scope="col">Sentence</th>
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {rules
                  .filter((r) => r.area === area)
                  .map((r) => (
                    <tr>
                      <td>
                        <a href={`/rules/${r.id}`}>{r.id}</a>
                      </td>
                      <td>{r.sentence}</td>
                      <td class="status">{statusText[r.status]}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </section>
        ))
      )}
    </Layout>
  );
}

function Version({ version }: { version: RuleVersion }) {
  return (
    <>
      <p>{version.sentence}</p>
      {version.examples.length > 0 && (
        <>
          <h3>Examples</h3>
          <ul>
            {version.examples.map((e) => (
              <li>{e}</li>
            ))}
          </ul>
        </>
      )}
      {version.reason && (
        <>
          <h3>Reason</h3>
          <p>{version.reason}</p>
        </>
      )}
    </>
  );
}

export type ApproveResult = "approved" | "nothing-to-approve";

export function RulePage({ rule, history, result }: { rule: Rule; history: ApprovedVersion[]; result?: ApproveResult }) {
  const { pending, approved } = rule;
  // The result comes from the URL, so it is shown only while the Rule's state still matches it.
  const message =
    result && approved && !pending
      ? result === "approved"
        ? `${rule.id} v${approved.number} is approved. Agents reading ${rule.id} through MCP now get this version.`
        : `${rule.id} has no pending version, so nothing changed. The approved version below is current.`
      : undefined;
  return (
    <Layout title={rule.id}>
      <h1>{rule.id}</h1>
      <p>
        Area: {rule.area} · Status: <span class="status">{statusText[rule.status]}</span>
      </p>
      {message && (
        // Focus moves here after Approve, so the outcome is read out and the next step is in reach.
        <div class="message" role="status" tabindex={-1} autofocus>
          {message}
        </div>
      )}
      {pending ? (
        <section aria-labelledby="pending">
          <h2 id="pending">{approved ? `Pending change (v${pending.number})` : `Pending version (v${pending.number})`}</h2>
          {approved ? (
            <>
              <p>Compared with the approved v{approved.number}, which stays in effect until this change is approved:</p>
              <DeltaView delta={delta(approved, pending)} />
            </>
          ) : (
            <Version version={pending} />
          )}
          <form method="post" action={`/rules/${rule.id}/approve`}>
            <button type="submit">
              Approve {rule.id} v{pending.number}
            </button>
          </form>
        </section>
      ) : (
        <p>No pending version.</p>
      )}
      {history.length > 0 && (
        <section aria-labelledby="approved">
          <h2 id="approved">Approved versions</h2>
          {history.map(({ version, delta }) => (
            <article aria-labelledby={`v${version.number}`}>
              <h3 id={`v${version.number}`}>v{version.number}</h3>
              <p>
                Approved by {version.approvedBy ?? "unknown"} on{" "}
                <time datetime={version.approvedAt?.toISOString()}>{version.approvedAt?.toISOString().slice(0, 16).replace("T", " ")} UTC</time>
              </p>
              <Version version={version} />
              {delta && (
                <>
                  <h4>Changes from v{version.number - 1}</h4>
                  <DeltaView delta={delta} />
                </>
              )}
            </article>
          ))}
        </section>
      )}
    </Layout>
  );
}

// Removals and additions are marked with text as well as color (ACCESSIBILITY.md §4).
function DeltaView({ delta }: { delta: Delta }) {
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
  const field = (label: string, items: Child[]) =>
    items.length === 0 ? (
      <p>{label}: unchanged.</p>
    ) : (
      <>
        <p>{label}:</p>
        <ul>{items}</ul>
      </>
    );
  return (
    <>
      {field("Sentence", delta.sentence ? [removed(delta.sentence.from), added(delta.sentence.to)] : [])}
      {field("Examples", [...delta.examples.removed.map(removed), ...delta.examples.added.map(added)])}
      {field("Reason", delta.reason ? [delta.reason.from && removed(delta.reason.from), delta.reason.to && added(delta.reason.to)].filter(Boolean) : [])}
    </>
  );
}

export function MessagePage({ title, message }: { title: string; message: string }) {
  return (
    <Layout title={title}>
      <h1>{title}</h1>
      <p>{message}</p>
      <p>
        <a href="/">Go to the list of all Rules</a>
      </p>
    </Layout>
  );
}
