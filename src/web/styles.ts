import { fonts } from "./fonts";

// The colors and fonts come from the brand strategy. Its green, amber and red are reserved for test results, so
// approvals, changes and warnings do not use them.
export const css = `
${fonts.map((f) => `@font-face { font-family: "${f.family}"; src: url(/fonts/${f.file}) format("woff2"); font-weight: ${f.weight}; font-display: swap; }`).join("\n")}
:root {
  color-scheme: light dark;
  --canvas: light-dark(#fff, #0d0f14); --surface: light-dark(#f8fafc, #161a22); --line: light-dark(#e2e8f0, #262c38); --edge: light-dark(#7b8494, #6b7485);
  --ink: light-dark(#111318, #f4f6fa); --soft: light-dark(#575b5f, #9ca3af); --old: light-dark(#6e7379, #7d8593);
  --accent: light-dark(#274bdb, #5b7cfa); --on-accent: light-dark(#fff, #0d0f14); --link: light-dark(#274bdb, #8fa6ff);
  --tint: light-dark(#e6ebfd, #222c4f); --selected: light-dark(#eef2ff, #1b2236);
  --sans: Inter, system-ui, sans-serif; --mono: "JetBrains Mono", ui-monospace, monospace; --title: "Space Grotesk", Inter, system-ui, sans-serif;
}
:root[data-theme=light] { color-scheme: light; }
:root[data-theme=dark] { color-scheme: dark; }
* { box-sizing: border-box; min-width: 0; }
[hidden] { display: none !important; }
body { margin: 0; background: var(--canvas); color: var(--ink); font: 15px/1.5 var(--sans); overflow-wrap: anywhere; }
button, input, textarea, select { font: inherit; color: inherit; }
::selection { background: var(--accent); color: var(--on-accent); }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
h1, h2, h3, p, ul, ol { margin: 0; }
a { color: var(--link); }
summary { cursor: pointer; list-style: none; }
summary::-webkit-details-marker { display: none; }
.hidden-text { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
.skip { position: absolute; left: 8px; top: -60px; z-index: 5; background: var(--canvas); padding: 8px 16px; border-radius: 6px; }
.skip:focus { top: 8px; }
.id { font: 500 13px/1.5 var(--mono); white-space: nowrap; }
.soft { color: var(--soft); }
/* Who did it says how: the outline and the icon differ, so it reads without colour. */
.via { display: inline-flex; align-items: center; gap: 4px; padding: 0 8px; border: 1px solid var(--edge); border-radius: 99px; font-size: 12px; font-weight: 500; line-height: 18px; color: var(--ink); }
.via.asked, .via.step { border-color: currentColor; }
.via.unasked { border: 1px dashed currentColor; font-weight: 700; }
.via.unrecorded { color: var(--soft); border-style: dashed; }
.via .icon { width: 12px; height: 12px; }
.icon { width: 15px; height: 15px; flex: none; stroke: currentColor; fill: none; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }

.top { display: flex; align-items: center; gap: 16px; padding: 0 20px; height: 56px; border-bottom: 1px solid var(--line); flex: none; }
.brand { display: flex; align-items: center; gap: 10px; flex: none; font: 500 19px/1 var(--title); letter-spacing: -.02em; color: var(--ink); text-decoration: none; }
.brand svg { width: 24px; height: 24px; }
.space-name { font-size: 14px; max-width: 16ch; overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.stage { margin-left: -2px; border: 1px solid var(--edge); border-radius: 4px; padding: 3px 5px; font: 500 11px/1 var(--mono); letter-spacing: 0; color: var(--soft); }
.find { flex: 0 1 420px; margin-inline: auto; }
.find input:placeholder-shown::-webkit-search-cancel-button { display: none; }
.find input { width: 100%; height: 36px; border: 1px solid var(--edge); border-radius: 6px; background: var(--canvas); padding: 0 12px; }
::placeholder { color: var(--soft); opacity: 1; }
.settings { flex: none; font-size: 14px; color: var(--soft); text-decoration: none; padding: 6px 8px; border-radius: 6px; }
.settings:hover { color: var(--ink); }
.settings[aria-current] { color: var(--ink); background: var(--selected); }
.find ~ .settings { margin-right: -8px; }
.docs { flex: none; margin-left: auto; font-size: 14px; color: var(--soft); text-decoration: none; padding: 6px 8px; border-radius: 6px; }
.docs:hover { color: var(--ink); }
.page-foot { max-width: 560px; margin: 0 auto; padding: 0 14px 24px; }
.find ~ .docs { margin: 0 -8px 0 0; }
.menu .docs { display: none; }
@media (max-width: 480px) { .top > .docs { display: none; } .menu .docs { display: block; margin: 0; padding-inline: 0; } }
.menu { position: relative; flex: none; }
.menu > summary { display: flex; align-items: center; gap: 6px; padding: 6px 8px; border-radius: 6px; font-size: 14px; color: var(--soft); }
.menu > summary:hover { color: var(--ink); }
.menu > summary .icon { rotate: 90deg; }
.menu > div { position: absolute; right: 0; top: calc(100% + 6px); z-index: 4; width: 220px; display: grid; gap: 12px; padding: 14px; background: var(--canvas); border: 1px solid var(--edge); border-radius: 8px; }

.button { display: inline-flex; align-items: center; justify-content: center; border: 1px solid var(--edge); background: var(--canvas); color: var(--ink); border-radius: 6px; padding: 0 16px; min-height: 40px; font-weight: 500; text-decoration: none; cursor: pointer; }
.button:hover { border-color: var(--ink); }
.button.main { background: var(--accent); border-color: var(--accent); color: var(--on-accent); font-weight: 600; }
.button.main:hover { background: color-mix(in oklab, var(--accent), var(--ink) 14%); }
.button.small { min-height: 34px; padding: 0 12px; width: fit-content; }
/* A second line inside a button, without making the button taller. */
.button:has(> small) { flex-direction: column; line-height: 1.15; }
.button > small { font-size: 12px; font-weight: 400; }

.app { height: 100dvh; display: flex; flex-direction: column; }
.split { flex: 1; min-height: 0; display: grid; grid-template-columns: minmax(300px, 400px) minmax(0, 1fr); }
.index { background: var(--surface); border-right: 1px solid var(--line); overflow-y: auto; padding-bottom: 24px; scrollbar-color: var(--edge) transparent; scroll-padding-top: calc(var(--filters, 52px) + 48px); }
.filterbar { position: sticky; top: 0; z-index: 3; display: flex; flex-wrap: wrap; gap: 8px; align-items: center; min-height: 52px; padding: 8px 12px; background: var(--surface); border-bottom: 1px solid var(--line); }
.chip { display: inline-flex; flex: none; gap: 6px; align-items: center; min-height: 34px; border: 1px solid var(--edge); border-radius: 6px; background: var(--canvas); color: var(--ink); padding: 0 10px; font-size: 14px; text-decoration: none; white-space: nowrap; }
.chip.on { background: var(--tint); border-color: var(--accent); }
.picker > summary .icon { rotate: 90deg; flex: none; }
.filterbar .area { overflow: hidden; text-overflow: ellipsis; }
.filterbar > .chip { flex: 0 1 auto; max-width: 100%; }
.picker .chosen { max-width: 140px; overflow: hidden; text-overflow: ellipsis; }
/* No top offset, so it opens under its button on whichever line of the bar that is. */
.picker > ul { position: absolute; left: 12px; width: min(300px, calc(100% - 24px)); max-height: min(420px, 60vh); overflow-y: auto; margin: 4px 0 0; padding: 6px; list-style: none; background: var(--canvas); border: 1px solid var(--edge); border-radius: 8px; }
.picker a { display: flex; gap: 8px; align-items: center; min-height: 36px; padding: 4px 8px; border-radius: 6px; color: var(--ink); font-size: 14px; text-decoration: none; }
.picker a:hover, .picker a[aria-current] { background: var(--tint); }
.picker a[aria-current] { font-weight: 600; }
.picker .count { margin-left: auto; color: var(--soft); font-variant-numeric: tabular-nums; }
/* The script measures the bar, which takes a second line when the filters that are on do not fit in one. */
.group > h2 { position: sticky; top: var(--filters, 52px); z-index: 1; background: var(--surface); display: flex; justify-content: space-between; font: 600 14px/1.4 var(--sans); padding: 14px 20px 8px; }
.group > h2 span { color: var(--soft); font-weight: 400; font-variant-numeric: tabular-nums; }
.group > h3 { font: 400 13px/1.4 var(--sans); color: var(--soft); padding: 8px 20px 2px; }
.group > p, .index > p.soft { font-size: 14px; color: var(--soft); padding: 2px 20px 4px; }
.group ul { list-style: none; padding: 0; }
.item { margin: 0 8px; border-radius: 6px; position: relative; }
.item:has(> .row:hover), .item:has(> [aria-current]) { background: var(--selected); }
.row { display: block; padding: 8px 12px; border-radius: 6px; color: var(--ink); text-decoration: none; }
.item .marks { padding: 0 12px 6px; margin-top: -4px; }
.row .state { display: flex; flex-wrap: wrap; gap: 0 8px; align-items: center; color: var(--soft); font-size: 13px; }
.row .state b { color: var(--ink); font-weight: 600; }
.row .questions { margin-left: auto; display: flex; gap: 6px; align-items: center; }
.row .sentence { display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; font-size: 14px; line-height: 1.45; margin-top: 2px; }
.row .moved, .row .wrote { display: block; color: var(--soft); font-size: 13px; margin-top: 2px; }
/* The checkbox has a column of its own, level with the id: it never touches the markers of the open Rule or the focus
   ring of the link, and a finger can press all 44px around it. */
.pick { position: absolute; top: 0; right: 0; width: 44px; height: 44px; padding-top: 9px; display: grid; place-items: start center; cursor: pointer; }
.pick input { width: 18px; height: 18px; margin: 0; accent-color: var(--accent); cursor: pointer; }
.item:has(> .pick) > .row { margin-right: 44px; padding-right: 4px; }
.picked { position: sticky; bottom: 0; z-index: 2; display: flex; flex-wrap: wrap; gap: 8px; margin-top: 16px; background: var(--surface); border-top: 1px solid var(--edge); }
.index > .picked { padding: 10px 20px; color: var(--ink); }
#archive { padding: 4px 20px 0; }
#archive .message { margin: 0; }
.index > .message { margin: 12px 20px; font-size: 14px; }
.index:not(:has(.pick :checked)) :is(.picked, #archive:not(:has(.message))) { display: none; }
/* A row that gets the focus stays above the bar. */
.index:has(.pick :checked) { scroll-padding-bottom: 76px; padding-bottom: 0; }
.index:has(.pick :checked) #archive { padding-bottom: 24px; }
.waiting .icon.state-icon { color: var(--link); }
/* The edge markers of the brand symbol: they bracket the Rule that is open, and let presses through to
   the checkbox under them. */
.item:has(> [aria-current])::before, .item:has(> [aria-current])::after { content: ""; position: absolute; top: 6px; bottom: 6px; width: 6px; border: 2px solid var(--accent); pointer-events: none; }
.item:has(> [aria-current])::before { left: 0; border-right: 0; }
.item:has(> [aria-current])::after { right: 0; border-left: 0; }

.marks { display: flex; flex-wrap: wrap; gap: 0 14px; font-size: 13px; }
.marks a { display: inline-flex; align-items: center; gap: 4px; min-height: 24px; color: var(--ink); text-decoration: underline; text-decoration-color: var(--edge); text-underline-offset: 3px; }
.marks a:hover { text-decoration-color: currentColor; }
.marks a.outdated { color: var(--soft); }
.meta + .marks { margin-top: 8px; font-size: 14px; }

.priority { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 28px; }
.build + .priority { margin-top: 12px; }
.priority [aria-pressed=true] { background: var(--tint); border-color: var(--accent); }
.priority .button { gap: 6px; }
.refinement { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin-top: 12px; }
.refinement .button, .refine .button { gap: 6px; }

.pane { display: flex; flex-direction: column; min-height: 0; }
.split.home .pane { grid-area: 1 / 2; }
.split.home .index { grid-area: 1 / 1; }
.queues { max-width: 34rem; }
.queues ul { list-style: none; padding: 0; margin-top: 20px; }
.queues li { display: flex; justify-content: space-between; align-items: center; gap: 12px; padding: 12px 0; border-top: 1px solid var(--line); }
.queues li div { display: grid; }
.queues li div a { font-weight: 600; color: var(--ink); }
.read:focus-visible { outline-offset: -2px; }
.read { flex: 1; overflow-y: auto; padding: 28px 40px 40px; scrollbar-color: var(--edge) transparent; }
.inner { max-width: 900px; margin-inline: auto; }
.back { display: none; }
.opened { display: flex; flex-wrap: wrap; gap: 4px 14px; align-items: baseline; margin-bottom: 8px; }
.opened .id { font-size: 22px; line-height: 1.3; }
.opened .position { color: var(--soft); font-size: 14px; }
.meta { display: flex; flex-wrap: wrap; gap: 4px 14px; align-items: center; color: var(--soft); font-size: 14px; }
.meta b { color: var(--ink); font-weight: 500; }
h1.rule, p.rule { font: 500 23px/1.42 var(--sans); letter-spacing: -.011em; margin-top: 14px; max-width: 46ch; text-wrap: pretty; }
.why { margin-top: 14px; max-width: 68ch; }
.views { display: none; flex-wrap: wrap; border: 0; padding: 0; margin: 16px 0 0; }
.scripted .views { display: flex; }
.views label { position: relative; display: flex; align-items: center; min-height: 36px; padding: 4px 8px; white-space: nowrap; border: 1px solid var(--edge); margin-left: -1px; font-size: 14px; cursor: pointer; }
.views label:first-of-type { margin-left: 0; border-radius: 6px 0 0 6px; }
.views label:last-of-type { border-radius: 0 6px 6px 0; }
.views input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; }
.views label:has(:checked) { background: var(--tint); border-color: var(--accent); font-weight: 600; z-index: 1; }
.views label:has(:focus-visible) { outline: 2px solid var(--accent); outline-offset: 2px; z-index: 2; }
.as-before, .as-after { display: none; }
.as-before .rule, .as-before .examples, .as-before .columns p { color: var(--old); }
.as-before > .label, .as-after > .label { margin: 16px 0 0; }
.as-before > .label + .rule, .as-after > .label + .rule { margin-top: 4px; }
.only-both { display: none; }
.label.details { border-top: 1px solid var(--line); padding-top: 16px; margin-top: 28px; }
html[data-change-view="both"] .label.details + .columns { margin-top: 12px; }
html[data-change-view="both"] .as-diff, html[data-change-view="new"] .as-diff { display: none; }
html[data-change-view="both"] .as-before, html[data-change-view="both"] .as-after, html[data-change-view="new"] .as-after { display: block; }
html[data-change-view="both"] .only-both { display: block; }
/* A citation is a link; the mark after its words says that it opens here. */
a.cite { text-decoration-thickness: 1px; text-underline-offset: 3px; border-radius: 3px; }
.scripted a.cite::after { content: "\\25BE" / ""; font-size: .6em; margin-left: 2px; }
a.cite[aria-expanded=true] { background: var(--tint); }
.cited, .cite-preview { display: grid; gap: 6px; justify-items: start; background: var(--surface); border: 1px solid var(--edge); border-radius: 8px; padding: 10px 14px; font: 400 15px/1.55 var(--sans); letter-spacing: normal; color: var(--ink); text-align: left; text-decoration: none; }
.cited-state { display: flex; flex-wrap: wrap; gap: 0 12px; color: var(--soft); font-size: 14px; }
.cited-controls { display: flex; flex-wrap: wrap; gap: 8px; }
.cited.below { margin: 8px 0; border-left: 3px solid var(--accent); max-width: 68ch; }
.cited.panel { position: fixed; z-index: 5; right: 0; top: 56px; bottom: 0; width: min(380px, 100%); align-content: start; overflow-y: auto; overscroll-behavior: contain; border-width: 0 0 0 1px; border-radius: 0; }
/* Room beside the panel, so it never covers the sentence that cites. */
@media (min-width: 1200px) { html.cited-panel .read { padding-right: 420px; } }
/* Beside the list, a narrower screen has no room for the panel and a readable sentence, so it opens at the bottom. */
@media (max-width: 1199px) {
  .cited.panel { top: auto; left: 0; width: auto; max-height: 55vh; border-width: 1px 0 0; border-radius: 16px 16px 0 0; box-shadow: 0 -8px 30px rgb(0 0 0 / .25); }
  html.cited-panel { scroll-padding-bottom: 55vh; }
  html.cited-panel .read { padding-bottom: 55vh; }
}
.cite-preview { position: fixed; z-index: 7; width: min(380px, calc(100vw - 16px)); max-height: 50vh; overflow-y: auto; box-shadow: 0 6px 20px rgb(0 0 0 / .18); }
.citers { margin-top: 28px; }
.citers ul { list-style: none; padding: 0; }
.citers li { border-top: 1px solid var(--line); padding: 10px 0; max-width: 68ch; }
.label { font: 500 14px/1.4 var(--sans); color: var(--soft); margin-bottom: 6px; }
.columns { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 2fr); gap: 28px 40px; margin-top: 28px; }
.examples { list-style: none; padding: 0; display: grid; gap: 12px; }
.columns li, .columns p { max-width: 68ch; text-wrap: pretty; }
.columns p.note { color: var(--soft); font-size: 14px; margin-bottom: 8px; }
del { color: var(--old); text-decoration: line-through; text-decoration-thickness: 1px; }
ins { background: var(--tint); text-decoration: underline; text-decoration-color: var(--accent); text-decoration-thickness: 2px; text-underline-offset: 3px; border-radius: 2px; }
.questions-list { margin-top: 28px; }
.question { border: 1px solid var(--line); border-radius: 8px; background: var(--surface); padding: 12px 16px; display: grid; gap: 4px; }
.question + .question { margin-top: 10px; }
.question .soft { font-size: 14px; }
.question > .action { margin-top: 6px; }
.build { margin-top: 28px; display: flex; gap: 10px; }
.build > .icon { margin-top: 4px; }
.history { margin-top: 28px; border-top: 1px solid var(--line); }
.history > h2 { padding-top: 16px; }
.history > ul { list-style: none; padding: 0; }
.history > ul > li { border-bottom: 1px solid var(--line); }
.entry { padding: 10px 0; display: flex; gap: 14px; }
.entry > .icon { margin-top: 4px; }
p.entry { padding-left: 29px; }
.history [open] > .entry > .icon { rotate: 90deg; }
.version { padding: 0 0 20px 29px; display: grid; gap: 14px; }
.version > p { max-width: 68ch; }
.version .columns { margin-top: 0; }

.bar { flex: none; border-top: 1px solid var(--line); background: var(--surface); padding: 12px 40px; }
.actions { display: flex; flex-wrap: wrap; gap: 8px 10px; align-items: center; }
.hint { flex: 1; min-width: 150px; font-size: 14px; line-height: 1.35; color: var(--soft); text-align: right; }
/* Always on the right, away from Approve: a second click must not approve the Rule that just opened. */
.next { margin-left: auto; }
/* An open form takes the place of the other actions. */
.actions:has(> details[open]) > :not([open]) { display: none; }
.action[open] { width: 100%; }
.action[open] > summary { all: unset; display: block; cursor: pointer; font-weight: 600; margin-bottom: 8px; }
html:not(.scripted) .action[open] > summary::after { content: "Close"; float: right; font-weight: 400; text-decoration: underline; }
.action[open] > summary:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.fields { display: grid; gap: 8px; }
.fields fieldset { border: 0; padding: 0; margin: 0; display: flex; flex-wrap: wrap; gap: 4px 20px; }
.fields .send { display: flex; flex-wrap: wrap; gap: 8px; }
textarea { width: 100%; min-height: 76px; border: 1px solid var(--edge); border-radius: 6px; background: var(--canvas); padding: 8px 12px; resize: vertical; }
/* The second click of a double click must not press the Approve button that takes the place of the first. */
.just-acted button { animation: arm .6s; }
@keyframes arm { 0%, 99% { pointer-events: none; } }

.message { display: flex; gap: 10px; background: var(--tint); border-radius: 8px; padding: 10px 16px; margin-bottom: 20px; }
.message > .icon { margin-top: 4px; }
/* A refusal looks different from an outcome without borrowing the colors of test results. */
.message.refused { background: var(--ink); color: var(--canvas); }
.message.refused a { color: inherit; }
.message blockquote { margin: 6px 0 0; padding-left: 12px; border-left: 1px solid currentColor; white-space: pre-wrap; }

/* Over the top bar, so it never covers the Rule that just opened. Without the script nothing could close it, so it stays in the page. */
.scripted .toast { position: fixed; top: 4px; left: 0; right: 0; z-index: 6; width: fit-content; max-width: min(640px, 100% - 16px); margin: 0 auto; border: 1px solid var(--edge); box-shadow: 0 6px 20px rgb(0 0 0 / .18); pointer-events: none; }
/* A click on its text reaches what it covers, so it is never in the way. */
.toast :is(a, button) { pointer-events: auto; }
.dismiss { flex: none; align-self: start; width: 28px; height: 28px; margin: -3px -8px 0 0; border: 0; border-radius: 6px; background: none; font-size: 20px; line-height: 1; cursor: pointer; }

.page { max-width: 560px; margin: 0 auto; padding: 12vh 20px 40px; display: grid; gap: 16px; }
.page h1 { font: 500 28px/1.25 var(--title); letter-spacing: -.02em; text-wrap: balance; }
.page :is(h2, h3) { font: 600 15px/1.4 var(--sans); margin-bottom: 4px; }
.page .message { margin: 0; }
.page.doc { max-width: 720px; padding-top: 32px; }
.doc ol { padding-left: 20px; }
/* 24 px between the centers of links in a list (WCAG 2.5.8). */
.doc li + li { margin-top: 4px; }
.doc li a { display: inline-block; min-height: 24px; }
.doc pre { overflow-x: auto; padding: 12px 16px; border: 1px solid var(--edge); border-radius: 8px; }
.doc code { font: 13px/1.6 var(--mono); }
.doc .wide { overflow-x: auto; }
.doc :is(th, td):first-child { white-space: nowrap; }
.doc table { border-collapse: collapse; }
.doc :is(th, td) { text-align: left; vertical-align: top; padding: 6px 12px 6px 0; border-bottom: 1px solid var(--line); }
.doc blockquote { border-left: 3px solid var(--edge); padding-left: 12px; }
.page ul { padding-left: 20px; }
.page form { display: flex; flex-wrap: wrap; gap: 10px; }
.page form.fields { display: grid; gap: 14px; }
.page .fields input:not([type=checkbox], [type=radio]) { display: block; width: 100%; height: 40px; margin: 4px 0; border: 1px solid var(--edge); border-radius: 6px; background: var(--canvas); padding: 0 12px; }
.page .fields input[aria-invalid] { border: 2px solid var(--ink); }
.fields .soft, .fields .error { font-size: 14px; }
.error { display: flex; gap: 8px; font-weight: 500; }
.error .icon { margin-top: 3px; }
.page .products { list-style: none; padding: 0; }
.products > li { border-top: 1px solid var(--line); padding: 14px 0; }
.products details { margin-top: 8px; }
.page details > form, .products form { margin-top: 12px; }
.page .roles { list-style: none; padding: 0; }
.fields fieldset.ticks { display: grid; gap: 8px; }
.ticks label, .fields label.tick { display: flex; gap: 10px; align-items: baseline; }
.ticks label .soft, .tick .soft { display: block; }
.ticks label.under { margin-left: 28px; }
.page .two { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 220px), 1fr)); gap: 16px 32px; }
.page .where { border: 1px solid var(--edge); border-radius: 8px; padding: 12px 16px; }
.page .where b { display: block; font: 500 17px/1.5 var(--mono); }
.start { max-width: 640px; display: grid; gap: 14px; }
.start h1 { font: 500 23px/1.3 var(--title); letter-spacing: -.02em; }
.start pre { margin: 0; padding: 12px 16px; border: 1px solid var(--line); border-radius: 8px; background: var(--surface); font: 13px/1.6 var(--mono); white-space: pre-wrap; }

.admin { flex: 1; min-height: 0; display: grid; grid-template-columns: 260px minmax(0, 1fr); }
.side { background: var(--surface); border-right: 1px solid var(--line); overflow-y: auto; padding: 8px 8px 24px; }
.side h2 { font: 600 14px/1.4 var(--sans); padding: 14px 12px 6px; }
.side ul { list-style: none; padding: 0; }
.side a { display: block; border-radius: 6px; padding: 7px 12px; color: var(--ink); text-decoration: none; }
.side a:hover, .side a[aria-current] { background: var(--selected); }
.side a[aria-current] { font-weight: 600; }
.side .register-link { color: var(--link); margin-top: 6px; }
.content { overflow-y: auto; }
.content > .page { max-width: 760px; margin: 0; padding: 28px 40px 48px; }
.page .facts { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 4px 16px; margin: 0; }
.page .facts dt { color: var(--soft); }
.page .facts dd { margin: 0; font: 500 13px/1.8 var(--mono); font-variant-ligatures: none; user-select: all; }
.part { border-top: 1px solid var(--line); padding-top: 18px; display: grid; gap: 10px; justify-items: start; }
.part > ul, .part > details, .part form.fields { justify-self: stretch; }
.page .part > h2 { font-size: 17px; margin: 0; }
.people { list-style: none; }
.page .people { padding: 0; }
.people > li { border-top: 1px solid var(--line); padding: 12px 0; }
.people > li:first-child { border-top: 0; padding-top: 0; }
.people details { margin-top: 8px; }
.fields select { display: block; width: 100%; height: 40px; margin: 4px 0; border: 1px solid var(--edge); border-radius: 6px; background: var(--canvas); padding: 0 8px; }

@media (max-width: 800px) {
  .admin { display: block; }
  .side { border-right: 0; border-bottom: 1px solid var(--line); padding: 4px 8px 10px; }
  .side h2 { padding: 8px 8px 2px; }
  .side ul { display: flex; flex-wrap: wrap; gap: 2px; }
  .side a { padding: 7px 8px; }
  .content { overflow: visible; }
  .content > .page { padding: 20px 16px 32px; }
  html { scroll-padding: 16px 0 140px; }
  .scripted .toast { padding: 8px 12px; font-size: 14px; }
  .top { padding: 0 14px; gap: 10px; }
  .top .login { display: none; }
  .app { height: auto; min-height: 100dvh; }
  .split { grid-template-columns: minmax(0, 1fr); }
  /* One thing at a time: the list, or the Rule the person opened. */
  .split.listing .pane, .split.reading .index, .app:has(> .listing) > .skip { display: none; }
  /* Beside the list, a message about the space, such as after switching, goes above it. */
  .split.listing:has(.pane .inner > .message) { grid-template-rows: auto 1fr; }
  .split.listing .pane:has(.inner > .message) { display: block; order: -1; }
  .split.listing .pane:has(.inner > .message) .read { padding-block: 12px; }
  .scripted .split.listing .pane:has(.inner > .toast) .read { padding-block: 0; }
  .split.listing .pane .inner > .message { margin: 0; }
  .split.listing .pane:has(.inner > .message) :is(.bar, .inner > :not(.message)) { display: none; }
  .index { overflow: visible; border: 0; }
  /* What waits comes before the list. */
  .split.home .pane { border-bottom: 1px solid var(--line); }
  .split.home :is(.pane, .index) { grid-area: auto; }
  /* The search and the filters stay in view while the page scrolls the list. */
  html:has(.split:is(.listing, .home)) { scroll-padding-top: calc(var(--filters, 52px) + 108px); }
  body:has(.split:is(.listing, .home)) .top { position: sticky; top: 0; z-index: 5; background: var(--canvas); }
  .filterbar { top: 56px; }
  .group > h2 { top: calc(var(--filters, 52px) + 56px); }
  .listing .item:has(> [aria-current]) { background: none; }
  .listing .item:has(> [aria-current])::before, .listing .item:has(> [aria-current])::after { content: none; }
  /* The Rule "All Rules" returns to. */
  .split:is(.listing, .home) .item:target { background: var(--selected); box-shadow: inset 0 0 0 2px var(--accent); }
  .back { display: inline-flex; margin-bottom: 14px; }
  .read { overflow: visible; padding: 16px 16px 28px; }
  .bar { position: sticky; bottom: 0; padding: 10px 16px; }
  .button { padding: 0 13px; }
  .hint { flex: none; width: 100%; order: -1; text-align: left; }
  .hint.optional { display: none; }
  h1.rule, p.rule { font-size: 20px; }
  .page { padding-top: 32px; }
  .columns { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 420px) { .app .brand .name, .app .space-name { display: none; } .priority span { flex-basis: 100%; } .views label { padding-inline: 4px; } }
/* Zoomed in, a fixed bar would cover most of the text. */
@media (max-height: 480px) { html { scroll-padding-bottom: 76px; } .app { height: auto; } .index, .read, .side, .content { overflow: visible; } .bar, body:has(.split:is(.listing, .home)) .top { position: static; } .filterbar { position: relative; top: auto; } .group > h2 { top: 0; } }
@media (prefers-reduced-motion: no-preference) {
  /* The script marks a Rule that is not the one the person was reading. Only the new page moves, so it takes clicks
     all the while. */
  /* Not the toast: a moving parent would carry it off the top of the page until the animation ends. */
  .read.entered > .inner > :not(.toast) { animation: enter .3s ease-out; }
  @keyframes enter { from { opacity: 0; translate: 0 64px; } }
  .scripted .toast { animation: drop .2s ease-out; }
  @keyframes drop { from { opacity: 0; translate: 0 -16px; } }
  .history .entry > .icon { transition: rotate .15s; }
}
`;
