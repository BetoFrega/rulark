import { fontFaces } from "../web/styles";

const tick = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23000' stroke-width='3.4'%3E%3Cpath d='M5 12.5l4.8 4.8L19 7.6'/%3E%3C/svg%3E") center/contain no-repeat`;

// The home page is a document of its own, without the styles of the app. Its script draws the lines; without the script
// (no .scripted on the root), and for who prefers less motion (no .moving), the page is the same text standing still.
export const homeCss = `
${fontFaces}
:root { color-scheme: light; --ink: #0d0f14; --soft: #575b5f; --blue: #2243d6; --accent: var(--blue); --pale: #dfe6ff; --grid: #cfd5e0; --dark-grid: #4a5265; --none: #8b93a3; --gutter: clamp(20px, 4.4vw, 72px); --title: "Space Grotesk", Inter, system-ui, sans-serif; --mono: "JetBrains Mono", ui-monospace, monospace; }
* { box-sizing: border-box; min-width: 0; }
[hidden] { display: none !important; }
body { margin: 0; background: #fff; color: var(--ink); font: 18px/1.5 Inter, system-ui, sans-serif; overflow-x: clip; -webkit-font-smoothing: antialiased; }
h1, h2, h3, p, pre, ul { margin: 0; padding: 0; }
a { color: inherit; text-underline-offset: 4px; }
h1, h2, h3 { font: 500 1em/1 var(--title); letter-spacing: -.04em; text-wrap: balance; }
::selection { background: var(--blue); color: #fff; }
:focus-visible { outline: 3px solid var(--blue); outline-offset: 3px; }
:is(.ink, .blue) :focus-visible { outline-color: #fff; }
html:not(.moving) * { transition: none !important; animation: none !important; }

.ink { background: var(--ink); color: #fff; }
.blue { background: var(--blue); color: #fff; }
.lead { font-size: clamp(18px, 1.5vw, 23px); line-height: 1.45; max-width: 46ch; text-wrap: pretty; }
.statement { font: 500 clamp(36px, min(6.5vw, 11.5svh), 128px)/1 var(--title); letter-spacing: -.045em; text-wrap: balance; }
.button { font: 600 17px/1.2 Inter, system-ui, sans-serif; min-height: 54px; padding: 0 24px; border-radius: 6px; border: 1.5px solid currentColor; background: none; color: inherit; cursor: pointer; display: inline-flex; align-items: center; text-decoration: none; }
.button.main { background: var(--ink); border-color: var(--ink); color: #fff; }
.button.main:hover { background: var(--blue); border-color: var(--blue); }
.blue .button.main { background: #fff; border-color: #fff; color: var(--ink); }
.blue .button.main:hover { background: var(--pale); border-color: var(--pale); }

#lines { position: absolute; left: 0; top: 0; width: 100%; height: 100lvh; z-index: 1; pointer-events: none; }
.front, .pitch, .asked h2, .answer > *, .turn .slot { position: relative; z-index: 2; }
.slot { display: block; position: relative; }
.drawn { font: 500 clamp(110px, 14vw, 230px)/1 var(--title); letter-spacing: -.05em; }
.scripted .drawn, .out-of-sight { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
html:not(.scripted) :is(.copy, .tabs, .picked, .map, .show-all .button) { display: none; }
#rule-tip { position: fixed; left: 0; top: 0; z-index: 5; pointer-events: none; background: #fff; color: var(--ink); font: 500 17px/1.3 var(--title); padding: 12px 16px; width: max-content; max-width: min(340px, 80vw); border-radius: 4px; opacity: 0; transition: opacity .15s; }
#rule-tip.on { opacity: 1; }
.pinned > :last-child { min-height: 100svh; }
.moving .pinned > :last-child { position: sticky; top: 0; }
.pinned > .front { padding: clamp(56px, 7svh, 104px) var(--gutter) clamp(36px, 5svh, 64px); }

.marks { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; font-size: 14px; line-height: 1.3; }
.marks > span { position: relative; }
.marks > span::before { content: ""; display: block; height: 22px; margin-bottom: 6px; background: var(--mark, currentColor); }
.marks > .older::before { background: repeating-linear-gradient(90deg, var(--older, var(--ink)) 0 5px, transparent 5px var(--dash, 8px)); }
.marks > .none::before { height: 2px; margin: 10px 0 16px; background: var(--none); }
.check { position: absolute; left: 6px; top: 0; width: 22px; height: 22px; border-radius: 50%; background: var(--mark, currentColor); }
.check::after { content: ""; position: absolute; inset: 1px; background: var(--tick, #fff); -webkit-mask: ${tick}; mask: ${tick}; }
#opening-marks, .stage-marks, .turn .slot { --mark: #fff; --tick: var(--blue); }
#opening-marks .check, .turn .check, .stage-marks .hops { animation: hop 1.5s both; }
.waiting .check { opacity: 0; animation: none !important; }
:is(#opening-marks, .turn) :nth-child(2) > .check { animation-delay: .22s; }
:is(#opening-marks, .turn) :nth-child(3) > .check { animation-delay: .44s; }
:is(#opening-marks, .turn) :nth-child(4) > .check { animation-delay: .66s; }
@keyframes hop {
  0% { transform: none; opacity: 0; animation-timing-function: cubic-bezier(.16, 1, .3, 1); }
  6% { opacity: 1; }
  42% { transform: translateY(calc(var(--up, 1) * -30px)) scale(1.15); animation-timing-function: ease-in-out; }
  68% { transform: translateY(calc(var(--up, 1) * -25px)) scale(1.15); animation-timing-function: cubic-bezier(.6, 0, .3, 1); }
  100% { transform: none; opacity: 1; }
}
/* The script draws these bars with the line of the Rule it follows. */
.scripted :is(#opening-marks, .followed) .marks > span::before { visibility: hidden; }

.opening { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); min-height: min(100svh, 980px); }
.pitch { padding: 0 clamp(24px, 3.4vw, 56px) clamp(28px, 4svh, 52px) var(--gutter); display: flex; flex-direction: column; }
nav { display: flex; align-items: center; gap: 22px; height: 88px; font-size: 16px; }
nav a { text-decoration: none; white-space: nowrap; }
nav a:hover { text-decoration: underline; }
nav .brand { font: 500 24px/1.5 var(--title); letter-spacing: -.02em; display: flex; gap: 10px; align-items: center; margin-right: auto; }
nav .brand:hover { text-decoration: none; }
.brand svg { width: 28px; }
.brand .stage { font: 500 11px var(--mono); letter-spacing: 0; border: 1px solid; border-radius: 4px; padding: 3px 5px; }
h1 { font-size: clamp(50px, min(5.7vw, 10.2svh), 112px); line-height: .96; margin: auto 0; padding: 24px 0; }
.pitch .lead { margin-bottom: 26px; max-width: 36ch; }
.actions { display: flex; flex-wrap: wrap; gap: 12px; }
.asked { display: grid; grid-template-rows: auto 1fr 1fr 1.15fr 2.2fr; }
.asked h2 { font-size: clamp(26px, 2.75vw, 50px); line-height: 1.08; letter-spacing: -.035em; background: #fff; border-left: 1.5px solid #b9c1d0; padding: clamp(20px, 3svh, 36px) clamp(24px, 3vw, 48px); }
.answer { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 20px; align-items: center; padding: 9px clamp(24px, 3vw, 48px); background: #e4e8f0; border-top: 1.5px solid #b9c1d0; font-size: 17px; line-height: 1.4; }
.answer p { max-width: 32ch; }
.answer b:not(.check) { display: block; font: 500 clamp(20px, 1.7vw, 30px)/1.2 var(--title); letter-spacing: -.02em; margin-bottom: 5px; }
.answer code { display: block; font: 500 15px var(--mono); }
.numeral { width: clamp(110px, 14vw, 250px); height: min(8.4vw, 12.5svh); }
html:not(.scripted) .numeral { height: auto; text-align: right; }
.numeral canvas { position: absolute; inset: 0; width: 100%; height: 100%; }
.numeral .drawn { font-size: 72px; }
.from-code { background: var(--ink); color: #fff; border: 0; }
.from-rulark { background: var(--blue); color: #fff; border: 0; align-items: end; row-gap: 26px; padding-top: 14px; padding-bottom: clamp(20px, 4svh, 44px); --up: .72; }
.from-rulark p { font-size: clamp(18px, 1.45vw, 22px); font-weight: 500; max-width: 26ch; }
.from-rulark b:not(.check) { font-size: clamp(28px, 2.6vw, 46px); margin-bottom: 8px; }
.from-rulark em { display: block; font-style: normal; font-weight: 400; font-size: 17px; margin-top: 8px; }
#opening-number { width: min(23vw, 46svh); height: min(12vw, 18svh); }
#opening-marks { grid-column: 1 / -1; }
@media (min-width: 901px) and (min-height: 1000px) { #opening-number { height: min(14vw, 23svh); } }

.questions > .front { min-height: 120svh; padding: clamp(80px, 13svh, 150px) var(--gutter); display: flex; flex-direction: column; justify-content: space-between; }
.questions h2 { font-size: clamp(48px, min(9vw, 17svh), 176px); line-height: .92; letter-spacing: -.05em; max-width: 11ch; }
.questions ul { list-style: none; margin-top: 34svh; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0 clamp(24px, 3vw, 56px); }
.questions li { background: var(--ink); font: 500 clamp(19px, 1.75vw, 28px)/1.25 var(--title); letter-spacing: -.02em; padding: 18px 0 30px; border-top: 1.5px solid var(--dark-grid); text-wrap: pretty; }

.moving .nobody { height: 165svh; }
.moving .agents { height: 230svh; }
.nobody { overflow-x: clip; }
.nobody .statement { line-height: 1.1; }
:is(.nobody, .agents) > .front { height: 100svh; display: grid; grid-template-rows: auto 1fr; padding-bottom: 0; }
:is(.nobody, .agents) .slot { margin: 28px calc(var(--gutter) * -1) 0; }
.keeps-going { position: relative; white-space: nowrap; }
.keeps-going::after { content: ""; position: absolute; left: 0; bottom: -.03em; width: 110vw; height: .065em; background: currentColor; transform-origin: 0 0; transition: transform 1.5s cubic-bezier(.6, 0, .2, 1); }
.scripted .keeps-going:not(.gone)::after { transform: scaleX(0); transition-duration: .2s; }

.moving .teams { height: 150svh; }
.teams > div { display: grid; grid-template: auto 1fr / repeat(2, minmax(0, 1fr)); row-gap: clamp(40px, 8svh, 90px); }
.teams > div > div { grid-row: span 2; display: grid; grid-template-rows: subgrid; min-height: 100svh; padding: clamp(56px, 10svh, 120px) var(--gutter); }
.teams > div > :last-child { border-left: 1.5px solid var(--dark-grid); }
.teams h2 { font-size: clamp(40px, min(5.6vw, 10svh), 100px); }

.moving .turn { height: 165svh; }
.turn > div { height: 100svh; display: grid; grid-template-rows: 1fr auto clamp(44px, 9svh, 92px) auto; gap: 18px; padding: clamp(56px, 9svh, 110px) var(--gutter) clamp(48px, 9svh, 100px); z-index: 2; }
.turn p { font: 500 clamp(36px, min(7vw, 12svh), 130px)/1 var(--title); letter-spacing: -.045em; text-wrap: balance; }
.turn .example { font-size: clamp(19px, 2.3vw, 36px); line-height: 1.2; letter-spacing: -.025em; }
.turn .slot { display: grid; grid-template-columns: repeat(4, 1fr); }
.turn .slot > span { position: relative; }
.turn .check { --size: clamp(28px, 3.4vw, 48px); width: var(--size); height: var(--size); left: clamp(8px, 1vw, 16px); top: calc(50% - var(--size) / 2); }
.mark-names { display: grid; grid-template-columns: repeat(4, 1fr); }
.turn .mark-names { font: 500 clamp(15px, 2vw, 30px)/1.2 var(--title); }

.gap > .front { padding: clamp(96px, 17svh, 190px) var(--gutter) clamp(72px, 12svh, 130px); }
.gap h2 { font-size: clamp(42px, min(7.2vw, 12.5svh), 132px); line-height: .96; letter-spacing: -.05em; }
.gap p { font-size: clamp(18px, 1.5vw, 23px); line-height: 1.45; max-width: 46ch; margin-top: 32px; }
.gap .imagine { font: 500 clamp(22px, 2.3vw, 36px)/1.25 var(--title); letter-spacing: -.02em; max-width: 34ch; margin-top: 44px; }

.change { position: relative; color: #fff; }
.moving .change { height: 270svh; }
.halves { position: absolute; inset: 0; }
.halves > div { height: 100%; background: linear-gradient(90deg, var(--blue) 50%, var(--ink) 50%); position: relative; }
.moving .halves > div { position: sticky; top: 0; height: 100svh; }
.wipe { position: absolute; right: 0; top: 0; width: 50%; height: 100%; background: var(--blue); clip-path: inset(100% 0 0 0); transition: clip-path .9s cubic-bezier(.16, 1, .3, 1); }
.change.deployed .wipe { clip-path: inset(0); }
.change > .front { height: 100svh; display: grid; grid-template: minmax(0, 1fr) auto / repeat(2, minmax(0, 1fr)); padding-inline: 0; }
html:not(.moving) .change > .front { height: auto; }
.half { padding: 0 var(--gutter); display: grid; grid-template-rows: auto 1fr minmax(110px, auto); justify-items: start; }
.half .slot { width: 100%; margin: clamp(20px, 4svh, 44px) 0; }
.half h3 { font-size: clamp(24px, 2.4vw, 40px); line-height: 1.1; }
.half p { font-size: clamp(17px, 1.4vw, 21px); line-height: 1.45; max-width: 36ch; }
html:not(.moving) .stages { display: grid; gap: 12px; padding-bottom: 28px; }
.stage-marks { grid-column: 1 / -1; padding: 0 var(--gutter); --older: rgb(255 255 255 / .75); --dash: 10px; }
.stage-marks .marks { grid-template-columns: 1fr 1fr calc(2 * var(--gutter) - 12px) 1fr 1fr; gap: 6px; font-size: clamp(16px, 1.3vw, 20px); }
.stage-marks .marks > :nth-child(3) { grid-column: 4; }
.stage-marks .marks > span::before { margin-bottom: 10px; }
.stage-marks :nth-child(4) > .hops { animation-delay: .18s; }

.moving .list { height: 190svh; }
.list > .front { height: 100svh; min-height: 680px; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, .86fr); gap: 0 clamp(40px, 6vw, 110px); }
html:not(.scripted) .list > .front { height: auto; min-height: 0; }
.list h2 { font-size: clamp(42px, min(5.6vw, 10svh), 96px); }
.list .lead { margin-top: 22px; }
.reading { display: flex; flex-direction: column; min-height: 0; }
.tabs { display: flex; flex-wrap: wrap; gap: 4px 26px; margin-top: clamp(20px, 3.6svh, 44px); }
.tabs button { border: 0; border-bottom: 4px solid transparent; background: none; cursor: pointer; padding: 0 0 6px; min-height: 44px; font: 500 clamp(18px, 1.5vw, 24px)/1.1 var(--title); letter-spacing: -.03em; color: var(--soft); }
.tabs [aria-pressed=true] { color: var(--ink); border-color: var(--blue); }
.tabs button:hover { color: var(--ink); }
.picked { margin-top: auto; display: grid; gap: 14px; --mark: var(--blue); }
.picked p { font-size: 16px; line-height: 1.35; color: var(--soft); display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; max-width: 62ch; }
.picked .far { color: #737679; }
.picked > div { border-block: 1.5px solid var(--ink); padding: 18px 0; min-height: 168px; display: grid; align-content: space-between; gap: 14px; }
.picked > div p { font: 500 clamp(20px, 1.75vw, 28px)/1.2 var(--title); letter-spacing: -.02em; color: var(--ink); -webkit-line-clamp: 4; max-width: none; }
.map { display: grid; grid-template-rows: auto 1fr auto auto; min-height: 0; }
.map .mark-names { font-size: 15px; padding-bottom: 12px; }
.map .slot { cursor: crosshair; touch-action: pan-y; }
.map:has(input:focus-visible) .slot { outline: 3px solid var(--blue); outline-offset: 8px; }
.map input { accent-color: var(--blue); position: absolute; opacity: 0; pointer-events: none; width: 1px; }
.key { display: flex; flex-wrap: wrap; gap: 6px 24px; margin-top: 18px; font-size: 16px; }
.key span { display: inline-flex; gap: 10px; align-items: center; }
.key span::before { content: ""; width: 34px; height: 10px; background: var(--blue); }
.key .older::before { background: repeating-linear-gradient(90deg, var(--ink) 0 5px, transparent 5px 8px); }
.key .none::before { height: 2px; background: var(--none); }

.all-rules > .front { padding: 28px var(--gutter) clamp(72px, 10vw, 150px); }
.show-all { display: flex; flex-wrap: wrap; gap: 14px 24px; align-items: center; }
#rows { margin: 36px 0 28px; border-bottom: 1.5px solid var(--grid); --mark: var(--blue); }
.scripted #rows:not(.open) { display: none; }
.row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 460px); gap: 12px 56px; align-items: center; padding: 22px 0; border-top: 1.5px solid var(--grid); }
.row p { font-size: clamp(18px, 1.55vw, 23px); line-height: 1.35; font-weight: 500; max-width: 52ch; text-wrap: pretty; }

.your-code { padding: clamp(72px, 10vw, 168px) var(--gutter) clamp(40px, 6svh, 72px); }
.your-code > .front { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 40px 72px; align-items: start; }
.your-code > .front > div { display: grid; gap: 26px; justify-items: start; }
:is(.your-code, .get-started) h2 { font-size: clamp(42px, 6.4vw, 104px); }
.your-code pre { background: #fff; color: var(--ink); padding: clamp(22px, 2.6vw, 40px); font: 400 clamp(14px, 1.08vw, 16.5px)/1.62 var(--mono); white-space: pre-wrap; border-radius: 6px; }
.your-code .slot { height: clamp(240px, 48svh, 520px); margin-top: clamp(48px, 9svh, 96px); }

.get-started { padding: clamp(72px, 10vw, 168px) var(--gutter); }
.get-started .lead { margin-top: 28px; }
.get-started > .slot { height: 25vw; margin-top: clamp(80px, 14svh, 160px); }
html:not(.scripted) :is(.nobody, .agents, .teams, .your-code, .get-started) .slot { display: none; }
.ways { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 36px 48px; margin-top: clamp(48px, 6vw, 88px); }
.ways > div { border-top: 1.5px solid var(--grid); padding-top: 20px; display: grid; gap: 12px; justify-items: start; align-content: start; }
.ways h3 { font-size: 28px; letter-spacing: -.03em; }
details { margin-top: 48px; }
summary { cursor: pointer; text-decoration: underline; text-underline-offset: 4px; min-height: 44px; }
details p { margin-bottom: 14px; }
details code { font: 400 14px/1.9 var(--mono); display: block; overflow-wrap: anywhere; }
footer { display: flex; flex-wrap: wrap; gap: 12px 28px; padding: 30px var(--gutter); background: #fff; border-top: 1.5px solid var(--grid); font-size: 16px; }
footer span { margin-right: auto; }

@media (max-width: 900px) {
  .opening, .your-code > .front, .row, .ways, .questions ul, .teams > div { grid-template-columns: minmax(0, 1fr); }
  .opening { min-height: 0; }
  .pitch { padding: 0 var(--gutter) 32px; }
  nav { height: 72px; gap: 16px; }
  nav .wide { display: none; }
  h1 { font-size: clamp(54px, min(6.9vw, 13.4svh), 124px); padding: 28px 0; margin: 0; }
  .asked { display: block; }
  .asked h2 { border-left: 0; border-top: 1.5px solid #b9c1d0; }
  .asked h2, .answer { padding-inline: var(--gutter); }
  .answer { min-height: 104px; padding-block: 14px; }
  .numeral { width: 104px; height: 62px; }
  .from-rulark { grid-template-columns: 1fr; gap: 18px; padding-block: 26px; --up: 1; }
  .from-rulark p { max-width: none; }
  #opening-number { width: 62vw; height: 36vw; margin: 6px 0 0; }
  .pinned > .front { padding-top: 64px; }
  .questions ul { margin-top: 36svh; }
  .questions li { padding: 14px 0; }
  .moving .nobody { height: 140svh; }
  .moving .agents { height: 190svh; }
  .keeps-going::after { transition-duration: 1.1s; }
  .moving .teams { height: auto; }
  .teams > div { grid-template-rows: none; row-gap: 0; }
  .teams > div > div { grid-row: auto; min-height: 72svh; grid-template-rows: auto 1fr; gap: clamp(40px, 8svh, 90px); }
  .teams > div > :last-child { border-left: 0; border-top: 1.5px solid var(--dark-grid); }
  .moving .turn { height: 130svh; }
  .turn > div { grid-template-rows: repeat(4, auto); align-content: center; gap: 14px; }
  .turn .example { margin-top: 48px; }
  .turn .slot { height: 64px; }
  .moving .change { height: 240svh; }
  .halves > div { background: linear-gradient(180deg, var(--blue) calc(50% - 32px), var(--ink) calc(50% - 32px)); }
  .moving .halves > div { height: max(100svh, 640px); top: min(0px, calc(100svh - 640px)); }
  .wipe { width: 100%; top: calc(50% - 32px); height: calc(50% + 32px); }
  .change > .front { grid-template: repeat(2, minmax(0, 1fr)) auto / minmax(0, 1fr); padding-block: 0 20px; min-height: 640px; }
  .moving .change > .front { top: min(0px, calc(100svh - 640px)); }
  .half { grid-template-rows: auto 1fr auto; padding-block: 20px; }
  .half .slot { margin: 12px 0; }
  .half p { font-size: 16px; line-height: 1.4; }
  .stages { min-height: 68px; }
  .stage-marks .marks { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 4px; font-size: 14px; }
  .stage-marks .marks > :nth-child(3) { grid-column: auto; }
  .stage-marks .marks > span::before { margin-bottom: 6px; }
  .moving .list, .list > .front { height: auto; }
  .moving .list > .front { position: relative; }
  .list > .front { grid-template-columns: 1fr; gap: 28px; }
  .reading { display: contents; }
  .list h2, .list .lead, .tabs { order: -1; }
  .list .lead, .tabs { margin-top: 0; }
  .tabs { flex-wrap: nowrap; overflow-x: auto; }
  /* Inside, because the row that scrolls cuts off what is around its buttons. */
  .tabs button:focus-visible { outline-offset: -3px; }
  .tabs button { white-space: nowrap; flex: none; }
  .picked { margin: 0; }
  .picked .far { display: none; }
  .picked > div { min-height: 200px; }
  .map { order: 1; }
  .map .slot { height: 46svh; }
  .map input { position: static; opacity: 1; pointer-events: auto; order: -1; width: 100%; height: 32px; margin: 0 0 16px; }
  .row { padding: 18px 0; }
  .your-code .slot { height: 300px; }
}
@media (max-width: 345px) {
  nav .to-list { display: none; }
  .marks, .stage-marks .marks, .map .mark-names, .turn .mark-names { font-size: 11px; }
}
/* Forced colors drop the backgrounds the lines are drawn over, so the numbers are text and the bars take its color. */
@media (forced-colors: active) {
  #lines, .numeral canvas, .map { display: none; }
  .scripted .drawn { position: static; width: auto; height: auto; clip-path: none; }
  .scripted .marks > span::before { visibility: visible !important; }
  .marks > span, .check { --mark: CanvasText; --older: CanvasText; --tick: Canvas; }
  .marks > span::before, .check, .check::after { forced-color-adjust: none; }
}
`;
