import type { Child } from "hono/jsx";
import { Text } from "../web/rule-pages";

// The first screen: an agent wants this page to be blue, the visitor approves it, and the page stays white until the
// visitor deploys it. The whole page is the production of its own rule, so the visitor sees that approved is not deployed.
//
// The steps, which homeScript moves through: 0 waits for approval, 1 approved, 2 merged, 3 tested, 4 deployed.
// data-from and data-until say in which steps an element shows. The server renders step 0. Texts that take each
// other's place share one grid cell (.stack), so nothing else moves between steps.
export function Trial() {
  return (
    <section class="trial wrap" data-step="0" aria-label="Try it: approve a rule of this page">
      <div class="say">
        <h1 class="stack" tabindex={-1}>
          <span data-until="1">
            Your agent rewrote a business rule. <br class="wide" />
            You decide if it counts.
          </span>
          <span data-from="1" data-until="3" hidden>
            Approved. Your agent <br class="wide" />
            is building version 2.
          </span>
          <span data-from="3" data-until="4" hidden>
            You said blue. <br class="wide" />
            It is still white.
          </span>
          <span data-from="4" hidden>
            Now it is blue, <br class="wide" />
            and Rulark knows it.
          </span>
        </h1>
        <div class="stack lead">
          <p data-until="1">Rulark keeps the rules your product follows, like the refund period or who can see a salary. Coding agents write them, you approve each version, and Rulark shows which one production runs.</p>
          <p data-from="1" data-until="3" hidden>Agents ask Rulark which version to build. A moment ago the answer was white.</p>
          <p data-from="3" data-until="4" hidden>Version 2 is approved, merged and tested, and nobody has deployed it. A ticket would say “Done”.</p>
          <p data-from="4" hidden>Here the rule is a color. In your product it is the refund period, the discount limit, or who can see a salary.</p>
        </div>
      </div>
      <p class="rule-text stack">
        <span data-until="1">
          This page <br />
          is <Text text="blue" change={{ from: "white", to: "blue" }} /><i>.</i>
        </span>
        <span data-from="1" hidden>
          This page <br />
          is <b>blue</b><i>.</i>
        </span>
      </p>
      <div class="steps stack">
        <div data-until="1" class="pending">
          <button type="button" class="button main" data-approve hidden>
            Approve blue
          </button>
          <p>
            <b>PAGE-001 v2, written by your agent, waits for you.</b>{" "}
            <span>Until you approve it, agents build white.</span>
          </p>
        </div>
        <div data-from="1" hidden class="reached">
          <ul>
            <Mark name="Approved v2" from={1}>by you, just now</Mark>
            <Mark name="Merged v2" from={2}>by your agent</Mark>
            <Mark name="Tested v2" from={3}>by a test for v2</Mark>
            <li class="live stack">
              <span data-until="4">
                <b>Deployed v1, Outdated</b> look around you
              </span>
              <span data-from="4" hidden>
                <b>Deployed v2</b> look around you
              </span>
            </li>
          </ul>
          <div class="deploy stack">
            <p data-until="4">
              <button type="button" class="button main" data-deploy disabled>
                Deploy it
              </button>
              <span class="stack">
                <span data-until="3">Waits for the merge and the tests.</span>
                <span data-from="3" hidden>Your pipeline does this part. Rulark reads it.</span>
              </span>
            </p>
            <p data-from="4" hidden class="just-shown">
              <a class="button main" href="/waitlist">
                Join the waitlist
              </a>
              <button type="button" class="plain" data-restart>
                Start over
              </button>
            </p>
          </div>
        </div>
      </div>
      <p class="hidden-text" role="status"></p>
    </section>
  );
}

// A mark that this step has not reached shows as an empty place, so the row keeps its shape.
function Mark({ name, from, children }: { name: string; from: number; children: Child }) {
  return (
    <li class="stack">
      <span data-until={String(from)}>
        <i aria-hidden="true"></i>
        <span class="hidden-text">{name}: not yet</span>
      </span>
      <span data-from={String(from)} hidden>
        <b>{name}</b> {children}
      </span>
    </li>
  );
}

// Without the script the page stays at the first step and shows no buttons.
export const homeScript = `
(() => {
  const root = document.documentElement;
  const trial = document.querySelector(".trial");
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const title = trial.querySelector("h1");
  const status = trial.querySelector("[role=status]");
  const button = (name) => trial.querySelector("[data-" + name + "]");
  let timers = [];
  let transition;
  const show = (step) => {
    trial.dataset.step = step;
    root.classList.toggle("deployed", step === 4);
    document.querySelector("meta[name=theme-color]").content = step === 4 ? "#2243d6" : "#ffffff";
    for (const el of document.querySelectorAll("[data-from], [data-until]"))
      el.hidden = step < Number(el.dataset.from ?? 0) || step >= Number(el.dataset.until ?? 9);
    button("deploy").disabled = step !== 3;
  };
  // Draws the change as one movement: the word slides into place, or the new page opens from the button (home-styles.ts).
  const change = (kind, step, focus) => {
    const update = () => {
      show(step);
      // The outcome is at the top of the trial.
      if (trial.getBoundingClientRect().top < 0) trial.scrollIntoView({ behavior: "instant" });
      focus.focus({ preventScroll: true });
    };
    if (!document.startViewTransition || calm.matches) return update();
    root.dataset.change = kind;
    const started = (transition = document.startViewTransition(update));
    // A transition that another one interrupted leaves the mark of the new one.
    started.finished.finally(() => transition === started && delete root.dataset.change);
  };
  const later = (step, words) => () => {
    show(step);
    status.textContent = words;
  };
  // Each button acts only in its own step, so a second click on Approve does not deploy.
  const steps = {
    approve: () => {
      status.textContent = "Approved v2.";
      change("approve", 1, title);
      timers = [setTimeout(later(2, "Merged v2."), 1400), setTimeout(later(3, "Tested v2. You said blue. It is still white. Production still has version 1."), 2600)];
    },
    deploy: () => {
      const { left, top, width, height } = button("deploy").getBoundingClientRect();
      root.style.setProperty("--x", left + width / 2 + "px");
      root.style.setProperty("--y", top + height / 2 + "px");
      status.textContent = "Deployed v2.";
      change("deploy", 4, title);
    },
    restart: () => change("restart", 0, button("approve")),
  };
  trial.addEventListener("click", ({ target }) => {
    const step = Number(trial.dataset.step);
    const action = target.closest("[data-approve]") && step === 0 ? "approve" : target.closest("[data-deploy]") && step === 3 ? "deploy" : target.closest("[data-restart]") && step === 4 ? "restart" : null;
    if (!action) return;
    timers.forEach(clearTimeout);
    steps[action]();
  });
  button("approve").hidden = false;

  const answers = document.querySelector(".answers");
  const decide = (state) => {
    for (const el of answers.querySelectorAll("[data-when]")) el.hidden = !el.dataset.when.split(" ").includes(state);
  };
  decide("pending");
  answers.addEventListener("click", ({ target }) => {
    const state = target.closest("[data-decide]")?.dataset.decide;
    if (!state) return;
    const bar = answers.querySelector(".decide");
    const { top } = bar.getBoundingClientRect();
    decide(state);
    scrollBy({ top: bar.getBoundingClientRect().top - top, behavior: "instant" });
    answers.querySelector("[data-decide]:not([hidden])").focus({ preventScroll: true });
    answers.querySelector("[role=status]").textContent = { approved: "Agents build version 2 now. Production still runs version 1, and Marina still waits for an answer.", withdrawn: "Version 1 stays the rule. Agents keep building 30 days." }[state] ?? "";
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
