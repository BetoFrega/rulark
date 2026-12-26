import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import { roles } from "../core/roles";
import { delta } from "../core/rules";
import { Brand } from "../web/layout";
import { filterInQuery, isFiltering, noFilter } from "../web/rule-index";
import { ChangeReason, MarksView, RuleIndex, RuleView, Text } from "../web/rule-pages";
import { css } from "../web/styles";
import { refundPeriod, refundPeriodBefore, refundRule, sampleRules } from "./home-sample";
import { homeCss } from "./home-styles";

const REPOSITORY = "https://github.com/BetoFrega/rulark";

// The sample screen shows what a person with every role sees.
const everyRole = new Set(roles);

// Whether a request is for Rulark's address itself, which shows the home page to who is not signed in. The link of a
// filtered list is not.
export function asksForHome(request: Request): boolean {
  const { pathname, searchParams } = new URL(request.url);
  return ["GET", "HEAD"].includes(request.method) && pathname === "/" && !isFiltering(filterInQuery(searchParams));
}

export function homeResponse(mcpUrl: string): Response {
  // Not stored, because the same address shows the list of Rules after sign-in.
  return new Response(String(<HomePage mcpUrl={mcpUrl} />), { headers: { "content-type": "text/html; charset=UTF-8", "cache-control": "no-store" } });
}

function HomePage({ mcpUrl }: { mcpUrl: string }) {
  return (
    <>
      {raw("<!DOCTYPE html>")}
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>Rulark: what does your product do today?</title>
          <meta name="description" content="Your agents write the rules of your product. Rulark records the person who approved each version, and shows which one production runs." />
          <style>{raw(css + homeCss)}</style>
        </head>
        <body class="home">
          <header class="wrap nav">
            <Brand label="Rulark alpha" />
            <nav aria-label="Page">
              <a href="#how" class="wide">
                How it works
              </a>
              <a href="#cloud" class="wide">
                Get started
              </a>
              <a href={REPOSITORY}>GitHub</a>
              <a href="/sign-in">Sign in</a>
            </nav>
          </header>
          <main>
            <Opening />
            <Questions />
            <Proofs />
            <Limits />
            <Cloud mcpUrl={mcpUrl} />
            <RunYourOwn />
          </main>
          <footer class="wrap foot">
            <p>Rulark is open source, AGPL-3.0</p>
            <nav aria-label="Footer">
              <a href={REPOSITORY}>GitHub</a>
              <a href={`${REPOSITORY}/tree/main/docs/adr`}>Architecture decisions</a>
              <a href="/sign-in">Sign in</a>
            </nav>
          </footer>
        </body>
      </html>
    </>
  );
}

// The brackets of Rulark's symbol run through the page: what stands between them is what holds.
function Opening() {
  return (
    <section class="opening">
      <div class="wrap">
        <h1>
          <span class="line">What does</span> <span class="line">your product</span>{" "}
          <span class="line">
            do <span class="held">today?</span>
          </span>
        </h1>
        <div class="intro">
          <div>
            <p class="lead">Your agents write the rules of your product. Rulark records the person who approved each version, and shows which one production runs.</p>
            <p class="soft stage-note">Rulark is in alpha: no version has been released yet, and how it works can still change.</p>
          </div>
          <p class="start-links">
            <a class="button main" href="#cloud">
              Start on Rulark Cloud
            </a>
            <a class="button" href="#run">
              Run your own
            </a>
            <a class="code-link" href={REPOSITORY}>
              Code on GitHub
            </a>
          </p>
        </div>
        <div class="held screen" role="img" aria-label="Rulark's list of rules, with SHOP-004 open: marina approved version 2 and theo took it to build. It is merged and tested, and production still runs version 1.">
          <div inert>
            <RuleIndex rules={sampleRules} products={[refundRule.product]} filter={noFilter} openId={refundRule.id} reading selection={undefined} roles={everyRole} />
            <div class="open-rule">
              <RuleView rule={refundRule} history={[]} context={{ filter: noFilter, products: [refundRule.product], roles: everyRole }} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function Questions() {
  return (
    <div id="how">
      <Question
        look="blue verdict"
        question="Which refund period is in production?"
        document={
          <>
            <b>14 days.</b> Someone edited the page last week.
          </>
        }
        ticket={
          <>
            <b>Closed.</b> It was closed when the code was merged.
          </>
        }
      >
        <p>
          <b>
            <span class="held">30 days.</span>
          </b>{" "}
          The 14-day version is merged, and production still runs v1.
        </p>
        <div inert>
          <MarksView rule={refundRule} />
        </div>
      </Question>
      <Question
        look="black"
        question="Did you approve this rule, or did your agent?"
        document="You edited the page. So did your agent, with your account."
        ticket="Approved, by whoever or whatever moved the card."
      >
        <p class="answer">
          <span class="held">You did.</span>
        </p>
        <div class="approval">
          <p class="statement">Your agent has no tool to approve rules. It writes, changes and questions them. You approve, signed in to the web app.</p>
          <div>
            <p>Say you are marina. An agent that opens the rule reads:</p>
            <pre class="code">
              {`v2  approvedBy: "marina"
    approvedAt: "2026-12-14"

v3  approvedBy: null
    `}
              <span class="soft">// nobody has approved it yet</span>
            </pre>
          </div>
        </div>
      </Question>
      <Question look="paper" question="What exactly changed?" document="Only the new text. The old one is somewhere in the page history." ticket="What someone typed when they opened it.">
        <p class="held change">
          <Text text={refundPeriod.sentence} change={delta(refundPeriodBefore, refundPeriod).sentence} />
        </p>
        <ChangeReason reason={refundPeriod.changeReason!} pending={false} />
      </Question>
      <Question
        look="blue"
        question="What should the coding agent build?"
        document="The newest text, approved or still under discussion."
        ticket="The text copied into it on the day it was opened."
      >
        <p class="versions" aria-hidden="true">
          v1 <span class="held">v2</span> v3
        </p>
        <p class="statement">The approved version, read from Rulark over MCP. A change that waits for approval is marked as pending.</p>
      </Question>
    </div>
  );
}

function Question({ look, question, document, ticket, children }: { look: string; question: string; document: Child; ticket: Child; children: Child }) {
  return (
    <section class={`poster ${look}`}>
      <div class="wrap">
        <h2>{question}</h2>
        <dl>
          <div>
            <dt>The requirement document says:</dt>
            <dd>{document}</dd>
          </div>
          <div>
            <dt>The ticket says:</dt>
            <dd>{ticket}</dd>
          </div>
          <div class="rulark-says">
            <dt>Rulark says:</dt>
            <dd>{children}</dd>
          </div>
        </dl>
      </div>
    </section>
  );
}

const proofs = [
  { mark: "Merged", when: "A pull request merged into main says it implements this version.", proof: "Implements SHOP-004 v2" },
  { mark: "Deployed", when: "The latest successful production deployment of the repository has that code.", proof: "environment: production" },
  { mark: "Tested", when: "At least one test names this version, and all that do passed in the last finished CI run on main.", proof: 'test("SHOP-004 v2: refuses day 15")' },
  { mark: "Outdated", when: "You approved a newer version than the one this mark proves.", proof: "Deployed v1, Outdated" },
];

function Proofs() {
  return (
    <section class="paper proofs">
      <div class="wrap">
        <h2>A mark appears when the product's repository has the proof, and links to it</h2>
        <dl>
          {proofs.map(({ mark, when, proof }) => (
            <div>
              <dt>{mark}</dt>
              <dd>{when}</dd>
              <dd>
                <code>{proof}</code>
              </dd>
            </div>
          ))}
        </dl>
        <p class="soft sample">The screens come from the app, with a sample bookshop. The answers sum up what it shows.</p>
      </div>
    </section>
  );
}

function Limits() {
  return (
    <div class="paper">
      <div class="wrap two-parts">
        <section>
          <h2>When a Markdown file is enough</h2>
          <p>For a prototype you build alone and throw away, keep the rules in a Markdown file. Rulark helps when several people and agents change the same product.</p>
        </section>
        <section>
          <h2>What it does not do yet</h2>
          <ul>
            <li>Rules are written by your agent. The web app is where you review, question and approve them.</li>
            <li>Code, deployments and test results come from GitHub. Test results are read from Vitest.</li>
            <li>It does not create tickets in Jira or any other tracker.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}

function Cloud({ mcpUrl }: { mcpUrl: string }) {
  return (
    <section id="cloud" class="blue cloud">
      <div class="wrap">
        <h2>Start on Rulark Cloud</h2>
        <p class="lead">Nothing to install. Sign in, connect your agent and approve your first rule.</p>
        <p class="who">Rulark Cloud will open to any GitHub account. Today it lets in only the accounts on its list.</p>
        <ol>
          <li>
            <h3>Sign in with GitHub</h3>
            <p>Your GitHub login is the name Rulark records on each approval.</p>
            <form method="post" action="/sign-in/github">
              <button type="submit" class="button main">
                Sign in with GitHub
              </button>
            </form>
          </li>
          <li>
            <h3>Connect your agent</h3>
            <p>In a terminal, run:</p>
            <pre class="code">claude mcp add --transport http rulark {mcpUrl}</pre>
            <p>Then open Claude Code, type /mcp and sign in to Rulark.</p>
          </li>
          <li>
            <h3>Ask for your first rule</h3>
            <p>For example: “Register my product Bookshop in Rulark with the prefix SHOP, and write a Rule that a refund never exceeds what the customer paid.” Then open Rulark and approve it.</p>
          </li>
        </ol>
      </div>
    </section>
  );
}

function RunYourOwn() {
  return (
    <section id="run" class="wrap two-parts">
      <div>
        <h2>Or run your own</h2>
        <p>Rulark is open source. You need Node 22 and Docker. Then open http://127.0.0.1:8787, connect your agent and ask for your first rule in the same way.</p>
        <p>
          On your machine, Rulark has no sign-in and serves one person: you write, change and approve rules, and it records each approval as “local user”, which does not prove who approved. For a team, and for the Merged, Deployed and Tested marks, deploy it to your own Cloudflare account.{" "}
          <a href={`${REPOSITORY}#sign-in-on-the-workers-entry`}>The settings it needs</a>
        </p>
      </div>
      <pre class="code">
        {`git clone ${REPOSITORY}
cd rulark
docker compose up -d
npm install
export DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/rulark
npm run db:migrate
npm start

`}
        <span class="soft"># in another terminal</span>
        {`
claude mcp add --transport http rulark http://127.0.0.1:8787/mcp`}
      </pre>
    </section>
  );
}
