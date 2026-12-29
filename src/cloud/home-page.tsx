import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import { Brand } from "../web/layout";
import { filterInQuery, isFiltering, noFilter } from "../web/rule-index";
import { RuleView, Text } from "../web/rule-pages";
import { css } from "../web/styles";
import { refundPeriod, refundRule } from "./home-sample";
import { homeScript, Trial } from "./home-trial";
import { homeCss } from "./home-styles";

const REPOSITORY = "https://github.com/BetoFrega/rulark";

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

const title = "Rulark: you approve the rules your agents write";
const description = "Rulark keeps the business rules of your product. Your coding agents write them, and you approve each version. It tells agents which one to build, and shows which one production runs.";

function HomePage({ mcpUrl }: { mcpUrl: string }) {
  return (
    <>
      {raw("<!DOCTYPE html>")}
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{title}</title>
          <meta name="description" content={description} />
          <meta property="og:title" content={title} />
          <meta property="og:description" content={description} />
          <style>{raw(css + homeCss)}</style>
          <noscript>
            <style>{raw(".trial .act { display: none; }")}</style>
          </noscript>
        </head>
        <body class="home">
          <a class="skip" href="#main">
            Skip to content
          </a>
          <header class="wrap nav">
            <Brand label="Rulark alpha" />
            <nav aria-label="Page">
              <a href="#questions" class="wide">
                How it works
              </a>
              <a href={REPOSITORY} class="wide">
                GitHub
              </a>
              <a href="#start">Get started</a>
              <a href="/sign-in">Sign in</a>
            </nav>
          </header>
          <main id="main">
            <div class="wrap opening">
              <h1>
                <span class="line">Your agent rewrote the refund rule.</span> <span class="line">You decide if it counts.</span>
              </h1>
              <p class="lead">Rulark keeps the business rules of your product. Your coding agents write them, and you approve each version. Rulark tells agents which one to build, and shows which one production runs.</p>
              <div class="go">
                <p>
                  <a class="button main" href="#start">
                    Start on Rulark Cloud
                  </a>
                  <a class="button" href="#run">
                    Run your own
                  </a>
                </p>
                <p class="soft">In alpha, and <a href={REPOSITORY}>open source on GitHub</a>. Rulark Cloud lets in only accounts added by hand for now. Anyone can run their own.</p>
              </div>
            </div>
            <Trial />
            <Questions />
            <App />
            <Proofs />
            <OwnRule />
            <Limits />
            <Start mcpUrl={mcpUrl} />
          </main>
          <footer class="wrap foot">
            <p>Rulark is open source, AGPL-3.0</p>
            <nav aria-label="Footer">
              <a href={REPOSITORY}>GitHub</a>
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

const places = ["The requirement document", "The ticket", "Rulark"];

function Questions() {
  return (
    <section id="questions" class="questions">
      <div class="wrap">
        <h2>
          <span class="line">Version 2 is merged, not deployed.</span> <span class="line">Ask three places what is true.</span>
        </h2>
        <table>
          <thead>
            <tr>
              <td></td>
              {places.map((place) => (
                <th scope="col">{place}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <Question
              question="Who approved it, you or your agent?"
              answers={[
                <Answer short="Hard to say">It shows an account, and your agent may use yours.</Answer>,
                <Answer short="Hard to say">Whoever, or whatever, moved the card.</Answer>,
                <Answer short="You did">Rulark gives your agent no tool to approve rules. That happens in the web app, signed in with your account.</Answer>,
              ]}
            />
            <Question
              question="Which refund period is in production?"
              answers={[
                <Answer short="14 days">Someone edited the page last week.</Answer>,
                <Answer short="Closed">It was closed when the code was merged.</Answer>,
                <Answer short="30 days">v2 is merged. Production still runs v1.</Answer>,
              ]}
            />
            <Question
              question="What exactly changed?"
              answers={[
                <Answer short="Look it up">It is somewhere in the page history.</Answer>,
                <Answer short="It depends">On what someone typed when they opened it.</Answer>,
                <Answer
                  short={
                    <span class="change">
                      <Text text="14 days" change={{ from: "30 days", to: "14 days" }} />
                    </span>
                  }
                >
                  Both versions, word by word, and the reason: {refundPeriod.changeReason}
                </Answer>,
              ]}
            />
            <Question
              question="Which version should the agent build?"
              answers={[
                <Answer short="The newest text">Approved or still under discussion.</Answer>,
                <Answer short="The copied text">As it was on the day the ticket was opened.</Answer>,
                <Answer short="v2">The approved version, read over MCP. A newer one that waits for you is marked as pending.</Answer>,
              ]}
            />
          </tbody>
        </table>
        <p class="soft">Typical answers, for the sample bookshop.</p>
      </div>
    </section>
  );
}

function Question({ question, answers }: { question: string; answers: Child[] }) {
  return (
    <tr>
      <th scope="row">{question}</th>
      {answers.map((answer, i) => (
        <td data-place={places[i]}>{answer}</td>
      ))}
    </tr>
  );
}

function Answer({ short, children }: { short: Child; children: Child }) {
  return (
    <>
      <b>{short}</b> <span>{children}</span>
    </>
  );
}

function App() {
  return (
    <section class="app-shot">
      <div class="wrap">
        <div>
          <h2>Every rule has one page</h2>
          <p>Here marina approved version 2 in the web app, so it is in effect. The text, the reason, the examples and the proof are in one place.</p>
          <p class="soft">Part of the app itself, with the sample bookshop.</p>
        </div>
        <div class="screen" role="img" aria-label="The page of SHOP-004 in Rulark: version 2, approved by marina in the web app, merged and tested. Production still has version 1, marked as Outdated. Below are the rule, why it changed, its examples and why it exists.">
          <div inert>
            <RuleView rule={refundRule} history={[]} context={{ filter: noFilter, products: [refundRule.product], roles: new Set() }} />
          </div>
        </div>
      </div>
    </section>
  );
}

const proofs = [
  { proof: "Implements SHOP-004 v2", where: "in a pull request merged into main", mark: "Merged v2" },
  { proof: 'test("SHOP-004 v2: refuses day 15")', where: "and every other test that names v2 passed in the last CI run on main", mark: "Tested v2" },
  { proof: "environment: production", where: "in the latest successful deployment, with that code", mark: "Deployed v2" },
  { proof: "you approve v3", where: "and the proof is still about v2", mark: "Deployed v2, Outdated" },
];

function Proofs() {
  return (
    <section class="proofs">
      <div class="wrap">
        <h2>
          <span class="line">Nobody sets a status by hand.</span> <span class="line">Each mark needs proof from your repository.</span>
        </h2>
        <dl>
          {proofs.map(({ proof, where, mark }) => (
            <div>
              <dt>
                <code>{proof}</code> <span>{where}</span>
              </dt>
              <dd>{mark}</dd>
            </div>
          ))}
        </dl>
        <p>Rulark checks that it merged and that the tests passed. Whether the code and the tests are right is still for your review to say.</p>
      </div>
    </section>
  );
}

// The Rule this page implements, as it was when the page was built. It names version 1 for good, so a later version
// does not make the text false.
function OwnRule() {
  return (
    <section class="own">
      <div class="wrap">
        <h2>
          <span class="line">This page has a rule too.</span> <span class="line">Check the proof.</span>
        </h2>
        <div class="held own-text">
          <p>The home page of Rulark Cloud says that a person approves the Rules agents write, and that Rulark shows what changed between versions, which version is in production and which version an agent should build.</p>
          <p>CLOUD-015 v1, written by an agent</p>
        </div>
        <dl>
          <OwnMark mark="Approved">by BetoFrega, on December 29, 2026</OwnMark>
          <OwnMark mark="Merged">
            <a href={`${REPOSITORY}/pull/67`}>in pull request 67</a>
          </OwnMark>
          <OwnMark mark="Tested">
            <a href={`${REPOSITORY}/actions/workflows/ci.yml?query=branch%3Amain`}>in the CI runs of main</a>
          </OwnMark>
          <OwnMark mark="Deployed">
            <a href={`${REPOSITORY}/deployments/production`}>You are looking at it</a>
          </OwnMark>
        </dl>
      </div>
    </section>
  );
}

function OwnMark({ mark, children }: { mark: string; children: Child }) {
  return (
    <div>
      <dt>{mark}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Limits() {
  return (
    <section class="limits">
      <div class="wrap">
        <div>
          <h2>When a Markdown file is enough</h2>
          <p>For a prototype you build alone and throw away, keep the rules in a Markdown file. Rulark helps when several people and agents change the same product.</p>
        </div>
        <div>
          <h2>What Rulark does not do yet</h2>
          <ul>
            <li>You cannot write a rule in the web app. Your agent writes it; you review, question and approve it there.</li>
            <li>Merges and deployments come only from GitHub, and test results only from Vitest or Playwright.</li>
            <li>It does not create tickets in Jira or any other tracker.</li>
          </ul>
        </div>
      </div>
    </section>
  );
}

const firstRequest = "Register my product Bookshop in Rulark with the prefix SHOP, and write a Rule that a refund never exceeds what the customer paid.";

function Start({ mcpUrl }: { mcpUrl: string }) {
  return (
    <section id="start" class="begin">
      <div class="wrap">
        <h2>Approve your first rule</h2>
        <p class="lead">Rulark is in alpha: no version has been released yet, and how it works can still change.</p>
        <div class="ways">
          <div>
            <h3>On Rulark Cloud</h3>
            <p>Nothing to install. Today it lets in only accounts added by hand. It will open to any GitHub account.</p>
            <ol>
              <li>
                <p>Sign in. Your GitHub login is the name Rulark records on each approval.</p>
                <form method="post" action="/sign-in/github">
                  <button type="submit" class="button main">
                    Sign in with GitHub
                  </button>
                </form>
                <p class="aside">
                  Not on the list? <a href="#run">Run your own today</a>
                </p>
              </li>
              <li>
                <p>Connect your agent. Run this in a terminal, then type /mcp in Claude Code to sign in to Rulark.</p>
                <Command id="connect-cloud" name="the command that connects Claude Code to Rulark Cloud">{`claude mcp add --transport http rulark ${mcpUrl}`}</Command>
              </li>
              <li>
                <p>Ask it for a rule, then open Rulark and approve it.</p>
                <Command id="first-rule" name="the request for a first rule">{firstRequest}</Command>
              </li>
            </ol>
          </div>
          <div id="run">
            <h3>On your own machine</h3>
            <p>Open to anyone today, to write and approve rules. The Merged, Tested and Deployed marks need your own Cloudflare account. You need Node 22 and Docker.</p>
            <ol>
              <li>
                <p>Start Rulark, then open http://127.0.0.1:8787.</p>
                <Command id="run-own" name="the commands that start Rulark">
                  {`git clone ${REPOSITORY}
cd rulark
docker compose up -d
npm install
export DATABASE_URL=postgres://postgres:postgres@127.0.0.1:5432/rulark
npm run db:migrate
npm start`}
                </Command>
              </li>
              <li>
                <p>Connect your agent from another terminal.</p>
                <Command id="connect-own" name="the command that connects Claude Code to your own Rulark">claude mcp add --transport http rulark http://127.0.0.1:8787/mcp</Command>
              </li>
              <li>
                <p>Ask it for a rule, then approve it in Rulark.</p>
                <Command id="first-rule-own" name="the request for a first rule">{firstRequest}</Command>
              </li>
            </ol>
            <p>
              It serves one person, without sign-in: each approval is recorded as “local user”, which does not prove who approved. For a team, and for the marks, publish it on your own Cloudflare account. <a href={`${REPOSITORY}#sign-in-on-the-workers-entry`}>The settings it needs</a>
            </p>
          </div>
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
