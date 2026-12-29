import type { Child } from "hono/jsx";
import { delta } from "../core/rules";
import { Text } from "../web/rule-pages";
import { refundPeriod, refundPeriodBefore, refundRule } from "./home-sample";

// The first screen lets the visitor approve a Rule and watch how far the approval gets. Blue is the approved version:
// it reaches the Rule, the agent, the repository and, only after a deployment, the customers.
//
// The steps, which homeScript moves through: 0 waits for approval, 1 approved, 2 merged, 3 tested, 4 deployed.
// data-from and data-until say in which steps an element shows; data-on says from which step a tile is blue. The
// server renders step 0.
export function Trial() {
  return (
    <section class="trial" data-step="0" aria-label="Try it: approve a rule of a sample bookshop">
      <Tile
        name="rule"
        on={1}
        before={
          <>
            <Head left={`${refundRule.id} v2, by your agent`} right="Waits for you" />
            <p class="held open rule-text">
              <Text text={refundPeriod.sentence} change={delta(refundPeriodBefore, refundPeriod).sentence} />
            </p>
            <p>Why it changes: {lowerFirst(refundPeriod.changeReason!)}</p>
            <div class="act">
              <button type="button" class="button main" data-approve>
                Approve v2
              </button>
              <p>Go ahead, it is a sample bookshop.</p>
            </div>
          </>
        }
        after={
          <>
            <Head left={`${refundRule.id} v2, approved by you`} right="Just now" />
            <p class="held rule-text">{refundPeriod.sentence}</p>
            <p class="why-line">Why it changed: {lowerFirst(refundPeriod.changeReason!)}</p>
            <div class="act">
              <p class="now" role="status" tabindex={-1}>
                <span data-from="1" data-until="2" hidden>Approved. Your agent reads v2 and builds it.</span>
                <span data-from="2" data-until="3" hidden>Merged. The tests that name v2 are running.</span>
                <span data-from="3" data-until="4" hidden>Merged and tested. Your customers still get v1.</span>
                <span data-from="4" hidden>Production runs v2, and Rulark shows it.</span>
              </p>
              <p data-from="1" data-until="4" hidden class="again">
                <button type="button" class="button main" data-deploy disabled>
                  Deploy the bookshop
                </button>
                <span data-until="3">Waits for the tests.</span>
                <span data-from="3" hidden>Rulark does not deploy. It reads GitHub.</span>
              </p>
              <p data-from="4" hidden class="again just-shown">
                <a class="button main" href="#start">
                  Start with your own rules
                </a>
                <button type="button" class="plain" data-restart>
                  Start over
                </button>
              </p>
            </div>
          </>
        }
      />
      <Tile
        name="agent"
        on={1}
        before={
          <>
            <Head left="Your agent reads" right="v1" />
            <Reads rows={[["approved", "v1, 30 days"], ["pending", "v2, 14 days"]]} />
            <p>So it has nothing new to build.</p>
          </>
        }
        after={
          <>
            <Head left="Your agent reads" right="v2" />
            <Reads rows={[["approved", "v2, 14 days"], ["approvedBy", "you"]]} />
            <p>So it builds v2.</p>
          </>
        }
      />
      <Tile
        name="repository"
        on={3}
        before={
          <>
            <Head left="GitHub shows" right="v1" />
            <ul class="proofs-now">
              <li data-until="1">Merged v1</li>
              <li data-from="1" data-until="2" hidden>
                Merged v1, <b>Outdated</b>
              </li>
              <li data-from="2" hidden>
                <b>Merged v2</b>
              </li>
              <li data-until="1">Tested v1</li>
              <li data-from="1" hidden>
                Tested v1, <b>Outdated</b>
              </li>
            </ul>
          </>
        }
        after={
          <>
            <Head left="GitHub shows" right="v2" />
            <ul class="proofs-now">
              <li>Merged v2</li>
              <li>Tested v2</li>
            </ul>
          </>
        }
      />
      <Tile
        name="customers"
        on={4}
        before={
          <>
            <Head
              left="Your customers get"
              right={
                <>
                  <span data-until="1">Deployed v1</span>
                  <span data-from="1" hidden>Deployed v1, Outdated</span>
                </>
              }
            />
            <Conversation answer="Yes. You get 30 days." />
          </>
        }
        after={
          <>
            <Head left="Your customers get" right="Deployed v2" />
            <Conversation answer="No. You get 14 days." />
          </>
        }
      />
    </section>
  );
}

const lowerFirst = (text: string) => text[0]!.toLowerCase() + text.slice(1);

function Tile({ name, on, before, after }: { name: string; on: number; before: Child; after: Child }) {
  return (
    <div class={`tile ${name}`} data-on={on}>
      <div class="face">{before}</div>
      <div class="face approved">{after}</div>
    </div>
  );
}

function Head({ left, right }: { left: string; right: Child }) {
  return (
    <p class="tile-head">
      <span>{left}</span> <span>{right}</span>
    </p>
  );
}

function Reads({ rows }: { rows: [string, string][] }) {
  return (
    <dl class="reads">
      {rows.map(([key, value]) => (
        <div>
          <dt>{key}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Conversation({ answer }: { answer: string }) {
  return (
    <div class="conversation">
      <p>“If I buy this book, can I return it after 20 days?”</p>
      <p class="reply">{answer}</p>
    </div>
  );
}

// Without the script the trial stays at the first step and shows no buttons.
export const homeScript = `
(() => {
  const trial = document.querySelector(".trial");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  let timers = [];
  const show = (step) => {
    trial.dataset.step = step;
    for (const el of trial.querySelectorAll("[data-from], [data-until]"))
      el.hidden = step < Number(el.dataset.from ?? 0) || step >= Number(el.dataset.until ?? 9);
    trial.querySelector("[data-deploy]").disabled = step !== 3;
    for (const tile of trial.querySelectorAll("[data-on]")) tile.classList.toggle("on", step >= Number(tile.dataset.on));
  };
  const land = () => trial.querySelector(".now").focus({ preventScroll: true });
  // Brings the trial into view when part of it is outside: its top after the approval, its end after the deployment,
  // where the customers get their new answer.
  const reveal = (block) => {
    const { top, bottom } = trial.getBoundingClientRect();
    if (top < 0 || bottom > innerHeight) trial.scrollIntoView({ block, behavior: calm.matches ? "auto" : "smooth" });
  };
  // Each button acts only in its own step, so a second click on Approve does not deploy.
  const steps = {
    approve: () => {
      show(1);
      timers = [setTimeout(show, 2800, 2), setTimeout(show, 5600, 3)];
      land();
      reveal(trial.offsetHeight > innerHeight ? "start" : "end");
    },
    deploy: () => {
      show(4);
      land();
      reveal("end");
    },
    restart: () => {
      show(0);
      trial.querySelector("[data-approve]").focus({ preventScroll: true });
    },
  };
  trial.addEventListener("click", ({ target }) => {
    const step = Number(trial.dataset.step);
    const action = target.closest("[data-approve]") && step === 0 ? "approve" : target.closest("[data-deploy]") && step === 3 ? "deploy" : target.closest("[data-restart]") && step === 4 ? "restart" : null;
    if (!action) return;
    timers.forEach(clearTimeout);
    steps[action]();
  });
  for (const button of document.querySelectorAll("[data-copy]")) {
    const text = document.getElementById(button.dataset.copy);
    const status = button.nextElementSibling;
    let timer;
    button.hidden = false;
    button.addEventListener("click", async () => {
      clearTimeout(timer);
      try {
        await navigator.clipboard.writeText(text.textContent);
        button.textContent = status.textContent = "Copied";
      } catch {
        getSelection().selectAllChildren(text);
        button.textContent = "Selected";
        status.textContent = "The browser refused to copy. The text is selected.";
      }
      timer = setTimeout(() => {
        button.textContent = "Copy";
        status.textContent = "";
      }, 3000);
    });
  }
})();
`;
