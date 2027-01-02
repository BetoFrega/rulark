import { raw } from "hono/html";
import { Brand } from "../web/layout";
import { filterInQuery, isFiltering } from "../web/rule-index";
import { homeImage } from "./home-image";
import { homeScript } from "./home-script";
import { homeRules, type MarkState } from "./home-rules";
import { homeCss } from "./home-styles";

const REPOSITORY = "https://github.com/BetoFrega/rulark";
const TITLE = "Rulark keeps your product’s rules, their history and their status";
const DESCRIPTION = "Rulark keeps your product’s rules in one list, and each one shows whether it is approved, in the code, in production and tested.";
const IMAGE_PATH = "/home.png";

// The Rule about invites, which the page follows from its opening to the list.
const FOLLOWED = "RULARK-047";

// Whether a request is for Rulark's address itself, which shows the home page to who is not signed in. The link of a
// filtered list is not.
export function asksForHome(request: Request): boolean {
  const { pathname, searchParams } = new URL(request.url);
  return ["GET", "HEAD"].includes(request.method) && pathname === "/" && !isFiltering(filterInQuery(searchParams));
}

// The picture that other sites show beside a link to the home page.
export function homeImageResponse(request: Request): Response | undefined {
  if (new URL(request.url).pathname !== IMAGE_PATH) return undefined;
  return new Response(Uint8Array.from(atob(homeImage), (c) => c.charCodeAt(0)), { headers: { "content-type": "image/png", "cache-control": "public, max-age=86400" } });
}

export function homeResponse(mcpUrl: string): Response {
  // Not stored, because the same address shows the list of Rules after sign-in.
  return new Response(String(<HomePage mcpUrl={mcpUrl} />), { headers: { "content-type": "text/html; charset=UTF-8", "cache-control": "no-store" } });
}

// The elements with data-lines say which color the lines of the script have over them. The ones with the class "front"
// stand before the lines, and "slot" is the room a drawing takes, with what it draws in text (drawn) for who does not
// see it.
function HomePage({ mcpUrl }: { mcpUrl: string }) {
  return (
    <>
      {raw("<!DOCTYPE html>")}
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{TITLE}</title>
          <meta name="description" content={DESCRIPTION} />
          <meta property="og:title" content={TITLE} />
          <meta property="og:description" content={DESCRIPTION} />
          <meta property="og:image" content={new URL(IMAGE_PATH, mcpUrl).href} />
          <meta property="og:image:width" content="1200" />
          <meta property="og:image:height" content="630" />
          <meta property="og:image:alt" content="A rule about invites, with the number 20 drawn in lines, approved, in the code, in production and tested." />
          <meta name="twitter:card" content="summary_large_image" />
          <style>{raw(homeCss)}</style>
          <script>{raw(`document.documentElement.classList.add("scripted", matchMedia("(prefers-reduced-motion: reduce)").matches ? "still" : "moving");`)}</script>
        </head>
        <body>
          <canvas id="lines" aria-hidden="true"></canvas>
          <div id="rule-tip" aria-hidden="true"></div>
          <Opening />
          <main>
            <Problem />
            <Turn />
            <Change />
            <List />
            <YourCode />
            <Start mcpUrl={mcpUrl} />
          </main>
          <footer class="front">
            <span>Rulark is open source, AGPL-3.0.</span>
            <a href="/docs">Docs</a>
            <a href={REPOSITORY}>GitHub</a>
            <a href="/sign-in">Sign in</a>
          </footer>
          <script>{raw(homeScript)}</script>
        </body>
      </html>
    </>
  );
}

const states: Record<MarkState, string> = { current: "yes", older: "older version", none: "no proof yet" };

// Every Rule on this page is approved, so its first mark is always there.
function Marks({ code, production, tested }: { code: MarkState; production: MarkState; tested: MarkState }) {
  const marks: [string, MarkState][] = [["Approved", "current"], ["Code", code], ["Production", production], ["Tested", tested]];
  return (
    <div class="marks">
      {marks.map(([name, state]) => (
        <span role="img" aria-label={`${name}: ${states[state]}`} class={state}>
          {name}
          {state === "current" && <b class="check" />}
        </span>
      ))}
    </div>
  );
}

function MarkNames() {
  return (
    <div class="mark-names front" aria-hidden="true">
      <span>Approved</span>
      <span>Code</span>
      <span>Production</span>
      <span>Tested</span>
    </div>
  );
}

function Numeral({ text }: { text: string }) {
  return (
    <span class="numeral" data-text={text}>
      <span class="drawn">{text}</span>
      <canvas aria-hidden="true"></canvas>
    </span>
  );
}

function Opening() {
  return (
    <header class="opening">
      <div class="pitch">
        <nav aria-label="Page">
          <Brand label="Rulark alpha" />
          <a href="#list" class="to-list">
            The list
          </a>
          <a href={REPOSITORY} class="wide">
            GitHub
          </a>
          <a href="/sign-in">Sign in</a>
        </nav>
        <h1>Rulark keeps your product’s rules, their history and their status.</h1>
        <p class="lead">You and your agents settle small rules all day, often without noticing. Here they stay in one list, and each one shows whether it is approved, in the code, in production and tested.</p>
        <div class="actions">
          <a class="button main" href="#start">
            Join the waitlist
          </a>
          <a class="button" href="#your-code">
            Check your own code
          </a>
        </div>
      </div>
      <div class="asked">
        <h2>Say someone asks: how many invites can one person send a day?</h2>
        <div class="answer">
          <p>
            <b>The requirements doc says</b>“We limit invites to prevent spam.”
          </p>
          <Numeral text="?" />
        </div>
        <div class="answer">
          <p>
            <b>A colleague said in the chat</b>“let’s say 20 for now, we can revisit”
          </p>
          <Numeral text="20?" />
        </div>
        <div class="answer from-code">
          <p>
            <b>The code says</b>
            <code>INVITES_A_DAY = 20</code> It works, and months later nobody knows where that number came from.
          </p>
          <Numeral text="20" />
        </div>
        <div class="answer from-rulark" data-lines="white">
          <p>
            <b>Rulark says</b>“A person can make at most 20 invites in 24 hours, counting all their spaces.”<em>Our own rule, approved.</em>
          </p>
          <span class="slot" id="opening-number">
            <span class="drawn">20.</span>
          </span>
          <div id="opening-marks">
            <Marks code="current" production="current" tested="current" />
          </div>
        </div>
      </div>
    </header>
  );
}

function Problem() {
  return (
    <>
      <section class="ink questions" id="questions" data-lines="white">
        <div class="front">
          <h2>Every feature comes with small rules that someone has to decide.</h2>
          <ul>
            <li>How many wrong passwords before we lock the account?</li>
            <li>Can the same coupon be used twice?</li>
            <li>Who can cancel an order that already shipped?</li>
            <li>The trial ends at midnight. Midnight where?</li>
            <li>Does a refund put the item back in stock?</li>
            <li>What do we keep when someone deletes their account?</li>
          </ul>
        </div>
      </section>
      <section class="ink pinned nobody" id="nobody" data-lines="white">
        <div class="front">
          <p class="statement">
            Whoever is building picks an answer and <span class="keeps-going">keeps going,</span>
            <br />
            and because it works, nobody looks at it again.
          </p>
          <div class="slot"></div>
        </div>
      </section>
      <section class="ink pinned agents" id="agents" data-lines="white">
        <div class="front">
          <p class="statement">That was already a problem when people typed the code. With agents you build faster, and pick many more answers a day.</p>
          <div class="slot"></div>
        </div>
      </section>
      <section class="ink pinned teams" id="teams" data-lines="white">
        <div>
          <div>
            <h2 class="front">Big companies have had tools for this for a long time.</h2>
            <div class="slot"></div>
          </div>
          <div>
            <h2 class="front">Small teams had a document and a chat.</h2>
            <div class="slot"></div>
          </div>
        </div>
      </section>
    </>
  );
}

function Turn() {
  return (
    <section class="blue pinned turn" id="turn" data-lines="white">
      <div>
        <p class="front">Now small teams have Rulark, made for one job: showing every rule and where it stands.</p>
        <p class="example front" aria-hidden="true">
          One of our own rules: a person can make at most 20 invites in 24 hours, counting all their spaces.
        </p>
        <div class="slot">
          {[1, 2, 3, 4].map(() => (
            <span aria-hidden="true">
              <b class="check" />
            </span>
          ))}
        </div>
        <MarkNames />
      </div>
    </section>
  );
}

// What the scroll goes through while the page shows a change on its way to production.
const stages: { production: string; code: MarkState; live: MarkState; tested: MarkState }[] = [
  { production: "The code for 50 is still being written, so your users get 20.", code: "older", live: "older", tested: "older" },
  { production: "The code for 50 is merged and tested, but not deployed, so your users still get 20.", code: "current", live: "older", tested: "current" },
  { production: "50 is deployed, so your users get it. The history shows what changed from 20 to 50, and why.", code: "current", live: "current", tested: "current" },
];

// Without motion the page tells every stage in words and shows the marks of the one where 50 and 20 differ.
function Change() {
  return (
    <>
      <section class="gap">
        <div class="front">
          <h2>When a rule changes, Rulark shows the gap until production catches up.</h2>
          <p>An agent can suggest a change, but the rule stays the same until a person approves it.</p>
          <p class="imagine">Imagine the product owner approved 50 invites, but production still allows 20.</p>
        </div>
      </section>
      <section class="pinned change" id="change" data-lines="white">
        <div class="halves">
          <div>
            <div class="wipe"></div>
          </div>
        </div>
        <div class="front">
          <div class="half">
            <h3>Approved</h3>
            <div class="slot">
              <span class="drawn">50</span>
            </div>
            <p>Agents build 50 because the product owner approved it.</p>
          </div>
          <div class="half">
            <h3>In production</h3>
            <div class="slot">
              <span class="drawn">20</span>
            </div>
            <div class="stages">
              {stages.map(({ production }) => (
                <p>{production}</p>
              ))}
            </div>
          </div>
          <div class="stage-marks">
            {stages.map(({ code, live, tested }, stage) => (
              <div hidden={stage !== 1}>
                <Marks code={code} production={live} tested={tested} />
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

function List() {
  return (
    <>
      <section class="pinned list" id="list">
        <div class="front">
          <div class="reading">
            <h2>Our own rules, in one list.</h2>
            <p class="lead">We build Rulark with Rulark. A person approves each rule, then GitHub marks when it was merged, deployed and tested, so nobody has to update the list by hand.</p>
            <div class="tabs"></div>
            <div class="picked" aria-live="polite"></div>
          </div>
          <div class="map">
            <MarkNames />
            <div class="slot"></div>
            <input type="range" min="0" value="0" aria-label="Rule" />
            <p class="key">
              <span>Yes</span>
              <span class="older">An older version of the rule</span>
              <span class="none">No proof yet</span>
            </p>
          </div>
        </div>
      </section>
      <section class="all-rules">
        <div class="front">
          <div class="show-all">
            <button type="button" class="button" aria-expanded="false" aria-controls="rows"></button>
            <p>Our list as it stood on December 30, 2026.</p>
          </div>
          <div id="rows">
            {homeRules.map(({ id, sentence, code, production, tested }) => (
              <div class="row" data-marks={`current ${code} ${production} ${tested}`} data-followed={id === FOLLOWED || undefined}>
                <p>{sentence}</p>
                <Marks code={code} production={production} tested={tested} />
              </div>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}

const prompt = `Find 5 business rules that exist only in this repository's code: limits, prices, deadlines, permissions, who may do what.

For each one, give me:
- the rule, in one sentence a non-developer understands
- the file and line that enforces it
- whether a test checks it
- where it is written down outside the code. If nowhere, write "only in the code".

Then pick the one most likely to be wrong, and write a two-sentence message asking our product owner whether it should work that way.

Do not change any file.`;

function YourCode() {
  return (
    <section class="blue your-code" id="your-code" data-lines="white">
      <div class="front">
        <div>
          <h2>See which rules exist only in your code.</h2>
          <p class="lead">
            Do you have this problem? Paste this prompt into your coding agent to find out. It picks five rules in your repository and tells you which ones were never written down anywhere else. You don’t need an account, and we never see your code.
          </p>
          <button type="button" class="button main copy">
            Copy the prompt
          </button>
          <p role="status" class="out-of-sight"></p>
        </div>
        <pre>{prompt}</pre>
      </div>
      <div class="slot"></div>
    </section>
  );
}

function Start({ mcpUrl }: { mcpUrl: string }) {
  return (
    <section class="get-started" id="start">
      <div class="front">
        <h2>Then keep them in one list.</h2>
        <p class="lead">Rulark is in alpha: no version has been released yet, and how it works can still change.</p>
        <div class="ways">
          <div>
            <h3>Rulark Cloud</h3>
            <p>Join with your GitHub account. We let people in by groups.</p>
            <a class="button main" href="/waitlist">
              Join the waitlist
            </a>
          </div>
          <div>
            <h3>Your own machine</h3>
            <p>Open source, for one person. Rules, versions and approvals, without the marks from GitHub.</p>
            <a href={`${REPOSITORY}#run-it-locally`}>How to run it</a>
          </div>
        </div>
        <details>
          <summary>Already in? Connect your agent</summary>
          <p>
            Claude Code <code>claude mcp add --transport http rulark {mcpUrl}</code>
          </p>
          <p>
            Codex <code>codex mcp add rulark --url {mcpUrl}</code>
          </p>
        </details>
      </div>
      <div class="slot"></div>
    </section>
  );
}
