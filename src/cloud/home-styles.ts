// The home page, on top of the styles of the app, whose screen it shows.
//
// Two things carry meaning. Solid blue is what Rulark holds as approved, so in the trial you see how far an approval
// got. The brackets of Rulark's symbol (.held) close around what a person approved.
export const homeCss = `
:root { color-scheme: light; scroll-behavior: smooth; scroll-padding: 0; }
.home { --paper: #f4f6fa; --night: #111318; --blue: #274bdb; background: var(--paper); font-size: 17px; line-height: 1.5; overflow-x: clip; overflow-wrap: break-word; }
.home .wrap { width: min(1520px, 100%); margin-inline: auto; padding-inline: var(--gutter); }
.home { --gutter: clamp(20px, 3.4vw, 56px); }
/* --side lines the content of the trial, which is as wide as the window, up with .wrap. */
main { container-type: inline-size; }
.trial { --side: max(var(--gutter), calc((100cqw - 1520px) / 2 + var(--gutter))); --inner: calc(100cqw - 2 * var(--side)); }
.home h2 { font: 500 clamp(32px, 4.4vw, 68px)/1.02 var(--title); letter-spacing: -.04em; text-wrap: balance; }
.home h3 { font: 500 clamp(24px, 2vw, 30px)/1.2 var(--title); letter-spacing: -.025em; }
.home p { text-wrap: pretty; }
.lead { font-size: clamp(18px, 1.45vw, 21px); line-height: 1.45; }
.home .button.main { background: var(--night); border-color: var(--night); color: #fff; }
.home .button.main:hover { background: #343a47; }
.home .button:not(.small) { min-height: 52px; padding-inline: 24px; font-size: 17px; }
.home a:not(.button, .brand, .skip) { color: inherit; text-decoration-thickness: 1px; text-underline-offset: 4px; }
.home a:not(.button):hover { text-decoration-thickness: 2px; }
.home :focus-visible { outline: 3px solid var(--ring, var(--blue)); outline-offset: 3px; }

.nav { display: flex; align-items: center; justify-content: space-between; height: 72px; }
.nav .brand { font-size: 23px; }
.nav .brand svg { width: 29px; height: 29px; }
.home :is(.nav, .foot) nav { display: flex; flex-wrap: wrap; gap: 0 clamp(16px, 2.4vw, 36px); }
.home :is(.nav, .foot) nav a { text-decoration: none; font-size: 16px; padding-block: 10px; }
.home :is(.nav, .foot) nav a:hover { text-decoration: underline; }

.opening { display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 6fr); gap: 20px clamp(24px, 4vw, 64px); align-items: end; padding-block: clamp(8px, 1.2vw, 20px) clamp(24px, 2.2vw, 36px); }
.opening h1 { grid-column: 1 / -1; font: 500 clamp(38px, 5.45vw, 86px)/1 var(--title); letter-spacing: -.045em; margin-left: -.04em; }
.opening h1 span { display: block; text-wrap: balance; }
.go p:first-child { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 24px; }
.go .soft { margin-top: 8px; font-size: 15px; }
@media (max-width: 480px) { .go p:first-child { gap: 10px; } .home .go .button { padding-inline: 14px; font-size: 16px; } }

/* The trial. Both faces of a tile share its place, and the blue one opens over the other from where the change came. */
.trial { display: grid; grid-template-columns: calc(var(--side) + .535 * var(--inner)) calc(.24 * var(--inner)) minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); min-height: min(500px, 70svh); border-block: 2px solid var(--night); }
.tile { display: grid; overflow: clip; }
.tile + .tile { border-left: 2px solid var(--night); }
.tile.rule { grid-row: 1 / 3; --x: 12%; --y: 88%; }
.tile.agent { --x: 0%; --y: 60%; }
.tile.repository { --x: 0%; --y: 50%; }
.tile.customers { grid-column: 2 / 4; border-top: 2px solid var(--night); --x: 10%; --y: 90%; }
.face { grid-area: 1 / 1; display: flex; flex-direction: column; padding: 22px clamp(18px, 1.8vw, 30px) 24px; background: var(--paper); }
.rule > .face { padding: 26px clamp(20px, 2.4vw, 40px) 30px var(--side); }
:is(.repository, .customers) > .face { padding-right: var(--side); }
.face.approved { background: var(--blue); color: #fff; visibility: hidden; clip-path: circle(0 at var(--x) var(--y)); --ring: #fff; }
.on > .face.approved { visibility: visible; clip-path: circle(150% at var(--x) var(--y)); }
.on > .face:not(.approved) { visibility: hidden; }
.home .approved .button.main { background: #fff; border-color: #fff; color: #1a2f8f; }
.home .approved .button.main:hover { background: #dbe2ff; }
.tile-head { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 0 16px; font-size: 15px; font-weight: 600; }
.home .trial .rule-text { font: 500 clamp(30px, 3.5vw, 58px)/1.12 var(--title); letter-spacing: -.035em; max-width: 15.4em; margin: clamp(18px, 1.8vw, 28px) 0; padding: .22em .75em .3em; text-wrap: wrap; }
.trial del { color: inherit; text-decoration-thickness: .07em; opacity: .62; }
.trial ins { background: none; text-decoration-color: currentColor; text-decoration-thickness: .055em; text-underline-offset: .1em; padding-inline: .14em; outline: .055em solid var(--night); outline-offset: -.055em; border-radius: 0; }
.act { padding-top: 24px; display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px; min-height: 72px; }
.approved .act > p { flex: 1 1 100%; }
.now { font: 500 clamp(20px, 1.7vw, 26px)/1.25 var(--title); letter-spacing: -.02em; }
/* The second click of a double click on Deploy must not press the link that takes its place. */
.just-shown > * { animation: arm .6s; }
.again { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 20px; }
.again > span { flex: 1 1 14em; font-size: 15px; }
.home .approved .button:disabled { background: none; border-color: #aebcf7; color: #fff; cursor: default; }
.plain { border: 0; background: none; padding: 12px 0; text-decoration: underline; text-underline-offset: 4px; cursor: pointer; }
.reads { margin: 14px 0; font: 15px/1.5 var(--mono); }
.reads > div { display: flex; flex-wrap: wrap; gap: 0 12px; }
.reads dt { min-width: 5.2em; opacity: .72; }
.approved .reads dt { opacity: 1; }
.reads dd { margin: 0; font-weight: 600; }
.home .proofs-now { list-style: none; padding: 0; margin-top: 12px; font: 500 clamp(17px, 1.45vw, 21px)/1.45 var(--title); letter-spacing: -.02em; }
.conversation { margin-block: auto; padding-block: 18px; }
.conversation p:first-child { font-size: clamp(17px, 1.35vw, 20px); }
.home .reply { font: 500 clamp(36px, 4.3vw, 63px)/1 var(--title); letter-spacing: -.045em; margin-top: 12px; text-wrap: balance; }

.held { position: relative; --bracket: #fff; --thick: clamp(5px, .5vw, 8px); --reach: clamp(14px, 1.3vw, 22px); }
.held::before, .held::after { content: ""; position: absolute; inset-block: 0; width: var(--reach); border: var(--thick) solid var(--bracket); }
.held::before { left: 0; border-right: 0; }
.held::after { right: 0; border-left: 0; }
.held.open { --bracket: #c3cad8; }
.held.open::before { transform: translateX(-9px); }
.held.open::after { transform: translateX(9px); }

.questions { padding-block: clamp(72px, 8vw, 136px) clamp(56px, 6vw, 104px); }
.questions h2 { max-width: 14em; }
.home table { width: 100%; border-collapse: collapse; margin-top: clamp(36px, 4vw, 64px); table-layout: fixed; }
.home :is(th, td) { text-align: left; vertical-align: top; padding: clamp(18px, 1.7vw, 28px) clamp(16px, 1.8vw, 32px); border-top: 1px solid var(--night); font-weight: 400; }
.home :is(th, td):first-child { padding-left: 0; width: 25%; }
.home thead :is(th, td) { border: 0; font-weight: 600; padding-block: 14px; }
.home tbody th { font: 500 clamp(20px, 1.6vw, 24px)/1.25 var(--title); letter-spacing: -.02em; }
.home td b { display: block; font: 400 clamp(24px, 2.3vw, 36px)/1.1 var(--title); letter-spacing: -.035em; margin-bottom: 8px; color: #575b5f; }
.home :is(th, td):last-child { background: var(--blue); color: #fff; border-color: #aebcf7; }
.home td:last-child b { color: #fff; font-weight: 600; }
.change del { color: #dbe2ff; font-weight: 400; text-decoration-thickness: .08em; }
.change ins { background: none; color: inherit; text-decoration: underline; text-decoration-color: currentColor; text-decoration-thickness: .07em; }

.app-shot { padding-block: clamp(56px, 6vw, 104px); }
.app-shot > .wrap { display: grid; grid-template-columns: minmax(0, 4fr) minmax(0, 8fr); gap: 36px clamp(32px, 5vw, 80px); align-items: center; }
.app-shot h2 + p { margin-top: 24px; }
.app-shot p + p { margin-top: 14px; }
.screen { background: #fff; border: 1px solid var(--edge); border-radius: 10px; padding: clamp(20px, 3vw, 48px); font-size: 16px; }
.screen h1.rule { font-size: clamp(22px, 2vw, 30px); line-height: 1.3; }
.screen h2.label { font: 500 14px/1.4 var(--sans); letter-spacing: 0; }
.screen :is(.history, form, .build) { display: none; }

.proofs { background: var(--night); color: #f4f6fa; padding-block: clamp(72px, 8vw, 136px); --ring: #8fa6ff; }
.proofs h2 { max-width: 15em; }
.proofs dl { margin: clamp(36px, 4.3vw, 63px) 0 0; }
.proofs dl > div { display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: 8px 40px; align-items: baseline; padding-block: clamp(18px, 1.8vw, 30px); border-top: 1px solid #6b7485; }
.proofs code { display: block; font: 500 clamp(17px, 1.7vw, 26px)/1.4 var(--mono); letter-spacing: -.02em; }
.proofs :is(dt span, dl + p) { color: #b4bccb; }
.proofs dl + p { border-top: 1px solid #6b7485; padding-top: 24px; }
.proofs dd { margin: 0; font: 500 clamp(26px, 2.9vw, 46px)/1.1 var(--title); letter-spacing: -.035em; }

.own { background: var(--blue); color: #fff; padding-block: clamp(72px, 8vw, 136px); --ring: #fff; }
.own h2 { max-width: 13em; }
.own-text { margin-top: clamp(32px, 3.4vw, 56px); padding: 22px clamp(28px, 3vw, 48px) 24px; max-width: 58em; }
.own-text p:first-child { font-size: clamp(18px, 1.5vw, 22px); line-height: 1.45; }
.own-text p + p { margin-top: 12px; font-weight: 600; font-size: 15px; }
.own dl { margin: clamp(32px, 3.4vw, 56px) 0 0; }
.own dl > div { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 9fr); gap: 0 32px; align-items: baseline; padding-block: clamp(12px, 1.1vw, 18px); border-top: 1px solid #aebcf7; }
.own dt { font-weight: 600; }
.own dd { margin: 0; font: 500 clamp(24px, 2.6vw, 40px)/1.15 var(--title); letter-spacing: -.035em; }
.own dl > :last-child dd { font-size: clamp(40px, 7vw, 112px); line-height: 1; letter-spacing: -.05em; }

.limits { padding-block: clamp(64px, 7vw, 120px) 0; }
.limits > .wrap, .ways { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 48px clamp(32px, 6vw, 104px); }
.limits h2 { font-size: clamp(26px, 2.4vw, 38px); line-height: 1.1; }
.limits :is(p, ul) { margin-top: 16px; max-width: 36em; }
.limits ul { padding-left: 20px; display: grid; gap: 10px; }

.begin { padding-block: clamp(72px, 8vw, 136px); }
.begin h2 { font-size: clamp(42px, 7.6vw, 124px); line-height: .96; margin-left: -.04em; }
.begin .lead { margin-top: 24px; max-width: 34em; }
.ways { margin-top: clamp(44px, 5vw, 84px); }
.ways > div { border-top: 2px solid var(--night); padding-top: 22px; scroll-margin-top: 24px; }
.ways h3 + p { margin-top: 8px; }
.ways ol { padding: 0; margin: 28px 0; list-style: none; counter-reset: step; display: grid; gap: 28px; }
.ways li { counter-increment: step; display: grid; grid-template-columns: 28px minmax(0, 1fr); }
.ways li::before { content: counter(step); font: 500 17px/1.5 var(--title); grid-row: span 9; }
.ways li > * { grid-column: 2; }
.ways form { margin-top: 14px; }
.ways .aside { margin-top: 12px; }
.command { margin-top: 12px; display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px 14px; background: var(--night); color: #f4f6fa; border-radius: 8px; padding: 16px 18px; --ring: #8fa6ff; }
.command pre { margin: 0; padding: 0; border: 0; background: none; color: inherit; font: 14px/1.7 var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; }
.command .button { min-height: 44px; align-self: start; background: none; border-color: #8b94a5; color: inherit; }
.command .button:hover { border-color: #fff; }

.foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 32px; padding-block: 28px; font-size: 16px; }

/* A laptop screen shows the whole trial. */
@media (min-width: 1001px) and (max-height: 780px) {
  .nav { height: 60px; }
  .opening { padding-block: 0 18px; gap: 14px 48px; }
  .opening h1 { font-size: min(5vw, 60px); }
  .trial { min-height: 400px; }
  .rule > .face { padding-block: 18px; }
  .home .trial .rule-text { font-size: min(3.2vw, 40px); margin-block: 14px; }
}
@media (max-width: 1000px) {
  .trial { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); grid-template-rows: none; min-height: 0; }
  .tile.rule { grid-column: 1 / -1; grid-row: auto; }
  .tile + .tile { border-top: 2px solid var(--night); }
  .tile.agent { border-left: 0; }
  .tile.agent > .face { padding-left: var(--side); }
  .tile.customers { grid-column: 1 / -1; border-left: 0; }
  .tile.customers > .face { padding-inline: var(--side); }
  .home .trial .rule-text { font-size: clamp(28px, 5vw, 50px); }
  .home .reply { font-size: clamp(36px, 6vw, 58px); }
  .app-shot > .wrap { grid-template-columns: minmax(0, 1fr); }
}
@media (max-width: 800px) {
  .home { font-size: 16px; }
  .nav { height: 60px; }
  .opening, .limits > .wrap, .ways, .proofs dl > div { grid-template-columns: minmax(0, 1fr); }
  /* Each question becomes a block, and each answer names its place. */
  .home :is(table, tbody, tbody th, td) { display: block; }
  .home thead { display: none; }
  .home tbody tr { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0 20px; border-top: 1px solid var(--night); padding-block: 24px; }
  .home tbody :is(th, td) { border: 0; padding: 0 0 14px; }
  .home tbody th:first-child { width: auto; font-size: 25px; }
  .home td::before { content: attr(data-place); display: block; font-weight: 600; font-size: 15px; }
  .home td b { font-size: 24px; margin-block: 2px; }
  .home tbody :is(th, td:last-child) { grid-column: 1 / -1; }
  .home td:last-child { padding: 16px; margin-inline: -16px; }
  .home td:last-child b { font-size: 34px; }
  .reads { font-size: 13.5px; }
  .home .proofs-now { font-size: 15px; }
  .tile-head { font-size: 14px; }
  .home .trial .rule-text { margin-block: 14px; }
  .rule > .face { padding-block: 18px; }
  .approved .why-line { display: none; }
}
@media (max-width: 480px) {
  .command { grid-template-columns: minmax(0, 1fr); }
  .command .button { justify-self: start; }
  .screen { margin-inline: calc(var(--gutter) * -.5); }
  .own dl > div { grid-template-columns: minmax(0, 1fr); }
}

@media (max-width: 640px) { .home .nav .wide { display: none; } }
@media (max-width: 380px) { .home .nav a[href="#start"] { display: none; } }

@media (prefers-reduced-motion: reduce) { :root { scroll-behavior: auto; } }
@media (prefers-reduced-motion: no-preference) {
  .face.approved { transition: clip-path .5s cubic-bezier(.7, 0, .8, .4), visibility 0s .5s; }
  .on > .face.approved { transition: clip-path .95s cubic-bezier(.3, 0, .15, 1), visibility 0s; }
  .on > .face:not(.approved) { transition: visibility 0s .95s; }
  /* The agent answers after the Rule. */
  .agent.on > .face.approved { transition-delay: .55s; }
  .agent.on > .face:not(.approved) { transition-delay: 1.5s; }
  .rule .approved .held::before, .rule .approved .held::after { transition: transform .5s cubic-bezier(.2, 1.4, .4, 1) .35s; }
  .rule:not(.on) .approved .held::before { transform: translateX(-60px); }
  .rule:not(.on) .approved .held::after { transform: translateX(60px); }
}
`;
