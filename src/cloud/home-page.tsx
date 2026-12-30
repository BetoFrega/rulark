import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import type { Rule } from "../core/rules";
import { Brand } from "../web/layout";
import { filterInQuery, isFiltering, noFilter } from "../web/rule-index";
import { RuleView, Text } from "../web/rule-pages";
import { css } from "../web/styles";
import { refundRule, refundRuleApproved, refundRuleWithdrawn } from "./home-sample";
import { homeScript, Trial } from "./home-trial";
import { homeCss } from "./home-styles";
import { homeImage } from "./home-image";

const REPOSITORY = "https://github.com/BetoFrega/rulark";

// Whether a request is for Rulark's address itself, which shows the home page to who is not signed in. The link of a
// filtered list is not.
export function asksForHome(request: Request): boolean {
  const { pathname, searchParams } = new URL(request.url);
  return ["GET", "HEAD"].includes(request.method) && pathname === "/" && !isFiltering(filterInQuery(searchParams));
}

const imagePath = "/home.png";

// The picture that other sites show beside a link to the home page.
export function homeImageResponse(request: Request): Response | undefined {
  if (new URL(request.url).pathname !== imagePath) return undefined;
  return new Response(Uint8Array.from(atob(homeImage), (c) => c.charCodeAt(0)), { headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" } });
}

export function homeResponse(mcpUrl: string): Response {
  // Not stored, because the same address shows the list of Rules after sign-in.
  return new Response(String(<HomePage mcpUrl={mcpUrl} />), { headers: { "content-type": "text/html; charset=UTF-8", "cache-control": "no-store" } });
}

const title = "Rulark: you approve the rules your agents write";
const description = "Rulark keeps the rules your product follows. Coding agents write them, you approve each version, and Rulark shows which one production runs.";

function HomePage({ mcpUrl }: { mcpUrl: string }) {
  return (
    <>
      {raw("<!DOCTYPE html>")}
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <meta name="theme-color" content="#ffffff" />
          <title>{title}</title>
          <meta name="description" content={description} />
          <meta property="og:title" content={title} />
          <meta property="og:description" content={description} />
          <meta property="og:image" content={new URL(imagePath, mcpUrl).href} />
          <meta property="og:image:width" content="1200" />
          <meta property="og:image:height" content="630" />
          <meta property="og:image:alt" content="This page is white, crossed out, blue." />
          <meta name="twitter:card" content="summary_large_image" />
          <style>{raw(css + homeCss)}</style>
        </head>
        <body class="home">
          <a class="skip" href="#main">
            Skip to content
          </a>
          <header class="wrap nav">
            <Brand label="Rulark alpha" />
            <nav aria-label="Page">
              <a href="#answers" class="wide">
                How it works
              </a>
              <a href={REPOSITORY} class="wide">
                GitHub
              </a>
              <a href="/sign-in">Sign in</a>
              <a href="/waitlist" class="button">
                Join the waitlist
              </a>
            </nav>
          </header>
          <main id="main">
            <Trial />
            <Witnesses />
            <Answers />
            <Found />
            <OwnRule />
            <Start mcpUrl={mcpUrl} />
          </main>
          <footer class="wrap foot">
            <p>
              PAGE-001: <span data-until="4">this page is white.</span>
              <span data-from="4" hidden>
                this page is blue.
              </span>
            </p>
            <nav aria-label="Footer">
              <a href={REPOSITORY}>Open source, AGPL-3.0</a>
              <a href={`${REPOSITORY}/tree/main/docs/adr`}>Architecture decisions</a>
              <a href="/sign-in">Sign in</a>
            </nav>
          </footer>
          <script>{raw(homeScript)}</script>
        </body>
      </html>
    </>
  );
}

const witnesses = [
  { who: "The pull request", says: "“14. I just do what I’m told.”" },
  { who: "The agent", says: "“It seemed reasonable.”" },
  { who: "The document", says: "“30. Or 14. Which copy did you open?”" },
  { who: "The ticket", says: "“Don’t look at me, I’m closed.”" },
  { who: "Production", says: "“14? I’m still giving 30.”" },
];

function Witnesses() {
  return (
    <section class="witnesses">
      <div class="wrap">
        <h2>Who said 14&nbsp;days?</h2>
        <p class="lead">Your shop gives refunds for 30 days. This morning, a pull request says 14, and the tests pass, because your agent changed them too. Merge it, and tomorrow a customer on day 20 is told no. You ask around.</p>
      </div>
      <dl>
        {witnesses.map(({ who, says }) => (
          <div class="wrap">
            <dt>{who}</dt>
            <dd>{says}</dd>
          </div>
        ))}
        <div class="rulark">
          <dt>With Rulark</dt>
          <dd>
            <span>Theo’s agent wrote 14.</span> <span>It says nobody asked.</span> <span>Nobody approved it.</span> <span>30 days is still the rule.</span>
          </dd>
        </div>
      </dl>
    </section>
  );
}

// The visitor can approve or withdraw this change, and see which answers that changes. data-when says in which states an
// element shows; homeScript switches them.
function Answers() {
  return (
    <section id="answers" class="answers">
      <div class="wrap">
        <div class="answers-head">
          <h2>Ask the rule instead.</h2>
          <p class="lead">Your agent can read it before it writes code. <a href={`${REPOSITORY}#claude-code-plugin`}>Our Claude Code plugin</a> tells it to build only what a person approved, and to link the rule in its pull request, so your reviewer is one click from the answer. Rulark does not stop the merge.</p>
        </div>
        <div class="screen">
          <div class="stack">
            <Screen when="pending" rule={refundRule} label="The page of SHOP-004 in Rulark. Version 1 is in effect, merged, tested and deployed. Version 2 waits for approval, and shows 30 days crossed out and 14 days added. An agent wrote it, and says nobody asked for it. Marina asked: Christmas gifts are opened after 14 days, do we refuse them?" />
            <Screen when="withdrawn" rule={refundRuleWithdrawn} label="The page of SHOP-004 in Rulark. Version 1, 30 days, is in effect, approved by marina, and it is merged, tested and deployed. Nothing waits for approval." />
            <Screen when="approved" rule={refundRuleApproved} label="The page of SHOP-004 in Rulark. Version 2, 14 days, is in effect, approved by you. Version 1 is still the one merged, tested and deployed, marked as Outdated. Marina's question is still open." />
          </div>
          <div class="decide">
            <button type="button" class="button main" data-decide="approved" data-when="pending" hidden>
              Approve SHOP-004 v2
            </button>
            <button type="button" class="button" data-decide="withdrawn" data-when="pending" hidden>
              Withdraw change
            </button>
            <button type="button" class="button" data-decide="pending" data-when="approved withdrawn" hidden>
              Start over
            </button>
            <p role="status"></p>
          </div>
          <div class="asked">
            <p>Your agent asks Rulark for SHOP-004, and gets (shortened):</p>
            <div class="stack">
              <Reply when="pending" rule={refundRule} />
              <Reply when="approved" rule={refundRuleApproved} />
              <Reply when="withdrawn" rule={refundRuleWithdrawn} />
            </div>
          </div>
        </div>
        <dl>
          <Fact question="Who approved it?" pending="Nobody yet." approved="You did." withdrawn="Marina, version 1.">
            Theo’s agent wrote version 2, and says nobody asked for it. Rulark gives your agent no tool to approve. A person does that in the web app.
          </Fact>
          <Fact
            question="What changed?"
            pending={
              <span class="change">
                <Text text="14 days" change={{ from: "30 days", to: "14 days" }} />
              </span>
            }
            withdrawn="Nothing."
          >
            Rulark shows each change word by word, with the reason for it.
          </Fact>
          <Fact question="What should the agent build?" pending="Version 1." approved="Version 2.">
            Agents read the approved version over MCP. One that waits for you reaches them marked as pending.
          </Fact>
          <Fact question="What is in production?" pending="Version 1." approved="Still version 1.">
            Nobody types that in. Rulark reads it from your deployments on GitHub.
          </Fact>
        </dl>
        <p class="markdown">
          <b>Rules in Markdown, reviewed in pull requests?</b> A pull request shows who approved a diff. It does not show, rule by rule, which version is in effect, tested and running.
        </p>
      </div>
    </section>
  );
}

type State = "pending" | "approved" | "withdrawn";

// Fields of get_rule's answer that say what to build and what production runs.
function Reply({ when, rule: { approved, pending, marks } }: { when: State; rule: Rule }) {
  const text = (version: Rule["approved"]) => version && `v${version.number} "…${version.sentence.slice(version.sentence.indexOf("within"))}"`;
  return (
    <pre data-when={when} hidden={when !== "pending"}>
      {`approved  ${text(approved)}
pending   ${text(pending) ?? "none"}
deployed  v${marks.deployed!.version}${marks.deployed!.outdated ? ", outdated" : ""}`}
    </pre>
  );
}

function Screen({ when, rule, label }: { when: State; rule: Rule; label: string }) {
  return (
    <div role="img" aria-label={label} data-when={when} hidden={when !== "pending"}>
      <div inert>
        <RuleView rule={rule} versions={[]} history={[]} context={{ filter: noFilter, products: [rule.product], rolesIn: () => new Set() }} />
      </div>
    </div>
  );
}

// Without an answer of its own, a state has the answer from before the decision.
function Fact({ question, children, ...answers }: { question: string; pending: Child; approved?: string; withdrawn?: string; children: Child }) {
  const own = (["approved", "withdrawn"] as const).filter((state) => answers[state]);
  const others = ["pending", "approved", "withdrawn"].filter((state) => !own.some((o) => o === state));
  return (
    <div>
      <dt>{question}</dt>
      <dd>
        <b data-when={others.join(" ")}>{answers.pending}</b>
        {own.map((state) => (
          <b data-when={state} hidden>
            {answers[state]}
          </b>
        ))}{" "}
        <span>{children}</span>
      </dd>
    </div>
  );
}

const found = [
  { file: "shipping.ts", code: "if (total >= 50) shipping = 0;", rule: "Orders of $50 or more ship for free.", later: "Approved, merged, tested and deployed." },
  { file: "discounts.ts", code: 'if (percent > 20) require("manager");', rule: "Only a manager can give a discount above 20%.", later: "Version 2 says 15%. Production still runs version 1.", behind: true },
  { file: "refunds.ts", code: "const FEE = 5; // temporary, March 2021", rule: "A returned book costs the customer $5.", later: "Archived. Nobody could say who wanted it." },
];

// How the rules of a product that already exists get in.
function Found() {
  return (
    <section class="found">
      <div class="wrap">
        <div class="found-head">
          <h2>You already have rules. They’re in the code.</h2>
          <p class="lead">Ask your agent to find them and write them down in Rulark. Then approve the true ones, and ask about the ones nobody remembers.</p>
        </div>
        <ul>
          {found.map(({ file, code, rule, later, behind }) => (
            <li>
              <p class="in-code">
                <span>{file}</span> <code>{code}</code>
              </p>
              <p class="in-rulark">
                <span>Waits for you</span> <b>{rule}</b>
              </p>
              <p class={behind ? "behind" : undefined}>
                <span>A month later</span> <b>{later}</b>
              </p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

// One of the Rules that Rulark itself is built from, with the proof of each mark.
function OwnRule() {
  const rule = "RULARK-004 v1";
  return (
    <section class="own">
      <div class="wrap">
        <div class="own-head">
          <h2>We build Rulark with Rulark. Check&nbsp;us.</h2>
          <div>
            <p class="own-text">“Approving a version records the GitHub login of the person who approved it, and the Rule’s history shows that login.”</p>
            <p>{rule}, one of our own rules. Nobody sets a mark by hand: each one needs proof.</p>
          </div>
        </div>
        <dl>
          <OwnMark mark="Approved" proof="its page in our Rulark">
            <a href="/public/rules/RULARK-004">by BetoFrega, on December 22, 2026</a>
          </OwnMark>
          <OwnMark mark="Merged" proof={`Implements ${rule}`}>
            <a href={`${REPOSITORY}/pull/15`}>in pull request 15</a>
          </OwnMark>
          <OwnMark mark="Tested" proof={`it("… records who and when (${rule})")`}>
            <a href={`${REPOSITORY}/actions/runs/52593091657`}>in the CI run of December 29, 2026</a>
          </OwnMark>
          <OwnMark mark="Deployed" proof="environment: production">
            <a href={`${REPOSITORY}/deployments/production`}>on the site you are looking at</a>
          </OwnMark>
        </dl>
        <p>When someone approves version 2, these marks turn Outdated until version 2 has its own proof. Whether the code and the tests are right is still for your review to say.</p>
      </div>
    </section>
  );
}

function OwnMark({ mark, proof, children }: { mark: string; proof: string; children: Child }) {
  return (
    <div>
      <dt>{mark}</dt>
      <dd>
        {children} <code>{proof}</code>
      </dd>
    </div>
  );
}

const firstRequest = "Register my product Bookshop in Rulark with the prefix SHOP, and write a Rule that a refund never exceeds what the customer paid.";

function Start({ mcpUrl }: { mcpUrl: string }) {
  return (
    <section class="begin">
      <div class="wrap">
        <h2>Now approve one of yours.</h2>
        <div class="join">
          <a class="button main" href="/waitlist">
            Join the waitlist
          </a>
          <p class="lead">Rulark Cloud has nothing to install, and everyone on your team signs in with GitHub, so each approval carries a name. You join with GitHub too, and we let people in a group at a time.</p>
        </div>
        <div class="ways">
          <details>
            <summary>
              <span>
                Run it on your own machine today <small>Open source, for one person</small>
              </span>
            </summary>
            <p>
              Check <a href={`${REPOSITORY}#run-it-locally`}>what it needs</a>, then start it:
            </p>
            <Command id="run-own" name="the commands that start Rulark">
              {`git clone ${REPOSITORY}
cd rulark && npm install && npm run local`}
            </Command>
            <p>Connect your agent from another terminal:</p>
            <Command id="connect-own" name="the command that connects Claude Code to your own Rulark">claude mcp add --transport http rulark http://127.0.0.1:8787/mcp</Command>
            <p>Ask it for a rule, then approve it at http://127.0.0.1:8787:</p>
            <Command id="first-rule" name="the request for a first rule">{firstRequest}</Command>
            <p>Nobody signs in there, so an approval does not prove who approved. For a team, and for the Merged, Tested and Deployed marks, <a href={`${REPOSITORY}#sign-in-on-the-workers-entry`}>publish it on your own Cloudflare account</a>.</p>
          </details>
          <details>
            <summary>
              <span>
                Already in? Connect your agent <small>Rulark Cloud, with Claude Code</small>
              </span>
            </summary>
            <p>
              <a href="/sign-in">Sign in</a>, then connect Claude Code:
            </p>
            <Command id="connect-cloud" name="the command that connects Claude Code to Rulark Cloud">{`claude mcp add --transport http rulark ${mcpUrl}`}</Command>
          </details>
        </div>
        <div class="limits">
          <h3>Before you start</h3>
          <ul>
            <li>Rulark is in alpha: no version has been released yet, and how it works can still change.</li>
            <li>It reads merges and deployments from GitHub, and test results from Vitest, Jest, Playwright or a JUnit XML report. It creates no tickets.</li>
            <li>For a prototype you build alone and throw away, a Markdown file is enough.</li>
          </ul>
        </div>
      </div>
    </section>
  );
}

function Command({ id, name, children }: { id: string; name: string; children: Child }) {
  return (
    <div class="command">
      <pre id={id}>{children}</pre>
      <button type="button" class="button small" data-copy={id} aria-label={`Copy ${name}`} hidden>
        Copy
      </button>
      <span class="hidden-text" role="status"></span>
    </div>
  );
}
