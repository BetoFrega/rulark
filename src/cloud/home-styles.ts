// The home page, on top of the styles of the app, whose screen it shows.
//
// The page starts white and turns blue when the visitor deploys its rule (home-trial.tsx), so every section without a
// colour of its own uses --bg, --ink and --quiet.
export const homeCss = `
:root { color-scheme: light; scroll-behavior: smooth; scroll-padding: 0; --bg: #fff; background: var(--bg); }
.deployed { --bg: #2243d6; }
.home { --ink: #111318; --quiet: #575b5f; --rule: #111318; --night: #111318; --ring: #274bdb; --gutter: clamp(20px, 3.6vw, 60px); background: var(--bg); color: var(--ink); font-size: 17px; line-height: 1.5; overflow-x: clip; overflow-wrap: break-word; }
.deployed .home { --ink: #fff; --quiet: #dfe6ff; --rule: #aebcf7; --ring: #fff; --accent: #fff; --on-accent: #2243d6; --soft: #dfe6ff; --edge: #aebcf7; }
.home .wrap { width: min(2000px, 100%); margin-inline: auto; padding-inline: var(--gutter); }
.home :is(h1, h2, h3), .rule-text, .home dd b, .witnesses dd, .own dd { font-family: var(--title); font-weight: 500; }
.home h2 { font-size: clamp(44px, 7.6vw, 124px); line-height: .94; letter-spacing: -.05em; margin-left: -.04em; text-wrap: balance; }
.home h3 { font-size: clamp(24px, 2.2vw, 34px); line-height: 1.15; letter-spacing: -.03em; }
.home p { text-wrap: pretty; }
.lead { font-size: clamp(18px, 1.4vw, 21px); line-height: 1.45; }
.home .button { min-height: 52px; padding-inline: 24px; background: none; border-color: var(--rule); color: var(--ink); font-size: 17px; font-weight: 600; white-space: nowrap; }
.home .button:hover { background: color-mix(in srgb, var(--ink) 9%, transparent); border-color: var(--ink); }
.home .button.main { background: var(--ink); border-color: var(--ink); color: var(--bg); }
.home .button.main:hover { background: color-mix(in srgb, var(--ink) 84%, var(--bg)); }
.home .button:disabled { background: none; border-color: var(--rule); color: var(--quiet); cursor: default; }
.home a:not(.button, .brand, .skip) { color: inherit; text-decoration-thickness: 1px; text-underline-offset: 4px; }
.home a:not(.button):hover { text-decoration-thickness: 2px; }
.home :focus-visible { outline: 3px solid var(--ring); outline-offset: 3px; }
.stack { display: grid; }
.stack > * { grid-area: 1 / 1; }
/* Texts that take turns keep the room of the longest one. */
.stack > [hidden] { display: revert !important; visibility: hidden; }
.stack > .pending[hidden], .deploy > [hidden] { display: flex !important; }
.stack > .reached[hidden] { display: grid !important; }

.nav { display: flex; align-items: center; justify-content: space-between; gap: 16px; height: 84px; }
.nav .brand { font-size: 23px; color: var(--ink); }
.nav .brand svg { width: 29px; height: 29px; }
.nav nav { flex: none; }
.home :is(.nav, .foot) nav { display: flex; flex-wrap: wrap; align-items: center; gap: 0 clamp(16px, 2.4vw, 36px); }
.home :is(.nav, .foot) nav a:not(.button) { text-decoration: none; font-size: 16px; padding-block: 10px; }
.home :is(.nav, .foot) nav a:not(.button):hover { text-decoration: underline; }
.home .nav .button { min-height: 44px; padding-inline: 18px; font-size: 16px; }

/* A strip of the next section shows that the page goes on. */
.trial { min-height: max(calc(100svh - 84px - 44px), 560px); display: grid; grid-template-rows: auto 1fr auto; padding-block: clamp(6px, 1.4vw, 22px) clamp(20px, 2vw, 34px); }
.say { display: grid; grid-template-columns: minmax(0, 8fr) minmax(0, 5fr); gap: 16px clamp(28px, 4vw, 72px); align-items: end; }
.home h1 { font-size: clamp(31px, 3.35vw, 58px); line-height: 1.02; letter-spacing: -.04em; margin-left: -.03em; text-wrap: balance; }
.say h1 > *, .say .lead > * { align-self: end; }
.say .lead { color: var(--quiet); }
.home .rule-text { align-self: center; font-size: min(15.6vw, 35svh, 308px); line-height: .95; letter-spacing: -.065em; margin-left: -.045em; padding-bottom: .1em; white-space: nowrap; }
.rule-text b { font-weight: inherit; }
.rule-text i { font-style: normal; }
.trial del { color: #8b94a5; text-decoration-thickness: .055em; }
.trial ins { background: none; padding: 0; color: #2243d6; text-decoration-thickness: .055em; text-underline-offset: .09em; }
.steps { border-top: 2px solid var(--rule); padding-top: 20px; }
.pending { display: flex; align-items: center; gap: 12px 24px; }
.pending b { font-weight: 600; }
.pending span { color: var(--quiet); }
.reached { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 16px 32px; align-items: start; }
.reached ul { list-style: none; padding: 0; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)) minmax(0, 1.5fr); gap: 12px 24px; }
.reached li > span { color: var(--quiet); font-size: 15px; }
.reached b { display: block; font: 500 clamp(18px, 1.5vw, 23px)/1.2 var(--title); letter-spacing: -.02em; color: var(--ink); }
.reached .next-up { color: var(--quiet); }
/* The only mark that is behind is the point of the screen. */
.live { margin: -10px 0; padding: 10px 16px; border-radius: 7px; }
[data-step="3"] .live { box-shadow: 0 4px #2243d6; border-radius: 0; }
.deploy p { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 18px; }
.deploy span { font-size: 15px; color: var(--quiet); max-width: 13em; line-height: 1.35; }
.plain { border: 0; background: none; padding: 12px 0; text-decoration: underline; text-underline-offset: 4px; cursor: pointer; }
/* The second click of a double click on Deploy must not press the link that takes its place. */
.just-shown:not([hidden]) > * { animation: arm .8s; }
@keyframes arm { from, to { pointer-events: none; } }

.witnesses { background: var(--night); color: #f4f6fa; padding-top: clamp(72px, 9vw, 150px); --ring: #8fa6ff; }
.home .witnesses h2 { font-size: clamp(60px, 13.4vw, 216px); line-height: .86; letter-spacing: -.06em; }
.witnesses .lead { margin-top: clamp(24px, 3vw, 48px); max-width: 27em; font-size: clamp(20px, 1.9vw, 28px); line-height: 1.35; color: #c6cdd9; }
.witnesses dl { margin: clamp(48px, 7vw, 116px) 0 0; }
.witnesses dl > div { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 10fr); gap: 6px 32px; align-items: baseline; padding-block: clamp(18px, 2vw, 32px); }
.witnesses dl > .wrap { background: linear-gradient(#4a5261 0 0) top / calc(100% - 2 * var(--gutter)) 1px no-repeat; }
.witnesses dt { font-size: clamp(16px, 1.3vw, 19px); font-weight: 600; }
.witnesses dd { margin: 0; font-size: clamp(30px, 4.9vw, 80px); line-height: 1; letter-spacing: -.045em; text-wrap: balance; }
.witnesses .rulark { background: var(--bg); color: var(--ink); padding: clamp(44px, 5.4vw, 88px) max(var(--gutter), calc((100% - 2000px) / 2 + var(--gutter))); }
.rulark dd span { display: block; }

.answers { padding-block: clamp(56px, 7vw, 116px) clamp(72px, 9vw, 150px); }
.answers > .wrap { display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: clamp(36px, 5vw, 80px); align-items: start; }
.answers-head { grid-column: 1 / -1; display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: 24px clamp(36px, 5vw, 80px); align-items: end; }
.answers-head p { font-size: clamp(19px, 1.7vw, 25px); line-height: 1.35; }
.answers dl { margin: 0; }
.answers dl > div { padding-block: 0 26px; }
.answers dl > div + div { border-top: 1px solid var(--rule); padding-top: 22px; }
.answers dt { font-weight: 600; }
.answers dd { margin: 0; }
.answers dd > b { display: block; font-size: clamp(32px, 3.5vw, 58px); line-height: 1.05; letter-spacing: -.045em; margin-block: 4px 8px; }
.answers dd > span { color: var(--quiet); }
.change del { color: var(--quiet); text-decoration-thickness: .06em; }
.change ins { background: none; padding: 0; color: inherit; text-decoration-thickness: .06em; text-underline-offset: .12em; }
/* The screen is the app as it is, so it keeps the colours of the app when the page turns blue. */
.screen { --accent: #274bdb; --on-accent: #fff; --quiet: #575b5f; --rule: #7b8494; --ring: #274bdb; --soft: #575b5f; --edge: #7b8494; --ink: #111318; background: #fff; color: var(--ink); border: 1px solid #111318; border-radius: 10px; padding: clamp(20px, 3vw, 48px); font-size: 16px; }
/* Its links lead nowhere here. */
.screen a { text-decoration: none; }
.screen h1.rule { font: 500 clamp(22px, 2vw, 30px)/1.3 var(--title); letter-spacing: -.02em; }
.screen h2.label { font: 500 14px/1.4 var(--sans); letter-spacing: 0; }
.screen :is(.history, form, .build, .columns) { display: none; }
.asked { margin: 0 calc(-1 * clamp(20px, 3vw, 48px)) calc(-1 * clamp(20px, 3vw, 48px)); padding: 18px clamp(20px, 3vw, 48px) 22px; border-radius: 0 0 9px 9px; background: #111318; color: #c6cdd9; font-size: 15px; }
.asked pre { margin: 10px 0 0; padding: 0; border: 0; background: none; color: #fff; font: 14px/1.7 var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; }
/* A shorter card takes less room; homeScript keeps the buttons where they were. */
.screen .stack > [hidden] { display: none !important; }
.decide { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 18px; margin: 28px calc(-1 * clamp(20px, 3vw, 48px)) 0; padding: 14px clamp(20px, 3vw, 48px); border-top: 1px solid #e2e8f0; background: #f8fafc; }
.home .decide .button { min-height: 44px; padding-inline: 18px; font-size: 16px; }
.decide { min-height: 80px; }
.decide p { font-weight: 600; min-width: min(100%, 15em); flex: 1; }
.decide p:empty { position: absolute; }
.home .decide .button.main { background: var(--accent); border-color: var(--accent); color: #fff; }
.home .decide .button.main:hover { background: #1c37a8; }

.markdown { grid-column: 1 / -1; font: 500 clamp(22px, 2.5vw, 40px)/1.2 var(--title); letter-spacing: -.03em; color: var(--quiet); max-width: 32em; }
.markdown b { font-weight: inherit; color: var(--ink); }
.found { padding-bottom: clamp(72px, 9vw, 150px); }
.found-head { display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: 24px clamp(36px, 5vw, 80px); align-items: end; }
.home .found h2 { font-size: clamp(42px, 6.2vw, 104px); }
.found ul { list-style: none; padding: 0; margin-top: clamp(36px, 4.5vw, 76px); }
.found li { display: grid; grid-template-columns: minmax(0, 4fr) minmax(0, 5fr) minmax(0, 3fr); gap: 0 clamp(24px, 3vw, 48px); border-top: 1px solid var(--rule); padding-top: 24px; }
.found li + li { margin-top: 32px; }
.found li span { display: block; font-size: 15px; color: var(--quiet); margin-bottom: 8px; }
.found .in-code { background: #111318; color: #fff; border-radius: 8px; padding: 14px 18px 18px; align-self: start; }
.found .in-code span { color: #b4bccb; }
.found code { font-variant-ligatures: none; font: 15px/1.5 var(--mono); }
.found .in-rulark b { font: 500 clamp(25px, 2.7vw, 44px)/1.08 var(--title); letter-spacing: -.04em; display: block; text-wrap: balance; }
.found li > p:last-child b { display: block; font: 500 clamp(19px, 1.5vw, 24px)/1.25 var(--title); letter-spacing: -.02em; }
.found .behind { box-shadow: -4px 0 var(--ink); padding-left: 16px; margin-left: -12px; align-self: start; }

.own { background: var(--night); color: #f4f6fa; padding-block: clamp(72px, 9vw, 150px); --ring: #8fa6ff; }
.own-head { display: grid; grid-template-columns: minmax(0, 7fr) minmax(0, 5fr); gap: 28px clamp(28px, 5vw, 88px); align-items: end; }
.own h2 { font-size: clamp(40px, 5.6vw, 92px); }
.own-text { font-size: clamp(18px, 1.5vw, 22px); line-height: 1.4; }
.own-text + p, .own dl + p, .own code { color: #b4bccb; }
.own-text + p { margin-top: 14px; }
.own dl { margin: clamp(36px, 5vw, 80px) 0 0; border-bottom: 1px solid #6b7485; }
.own dl > div { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: 0 32px; align-items: baseline; padding-block: clamp(16px, 1.6vw, 26px); border-top: 1px solid #6b7485; }
.own dt { font: 500 clamp(34px, 4.6vw, 76px)/1 var(--title); letter-spacing: -.045em; }
.own dd { margin: 0; font-size: clamp(20px, 2vw, 32px); line-height: 1.25; letter-spacing: -.025em; }
.own code { display: block; font: 400 15px/1.5 var(--mono); letter-spacing: 0; margin-top: 4px; }
.own dl + p { margin-top: 28px; max-width: 44em; }

.begin { padding-block: clamp(72px, 9vw, 150px) clamp(56px, 6vw, 100px); }
.join { display: grid; grid-template-columns: auto minmax(0, 34em); gap: 20px clamp(28px, 4vw, 64px); align-items: center; margin-top: clamp(32px, 4vw, 64px); }
.home .join .button { min-height: clamp(68px, 6.4vw, 104px); padding-inline: clamp(32px, 3.6vw, 60px); font: 500 clamp(24px, 2.4vw, 38px)/1 var(--title); letter-spacing: -.03em; border-radius: 10px; }
.ways { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 0 clamp(32px, 6vw, 104px); margin-top: clamp(48px, 6vw, 100px); align-items: start; }
.ways details { border-block: 1px solid var(--rule); padding-block: 4px; }
.ways summary { display: flex; justify-content: space-between; gap: 16px; padding-block: 16px; font: 500 clamp(22px, 2vw, 32px)/1.2 var(--title); letter-spacing: -.03em; }
.ways small { display: block; margin-top: 6px; font: 400 16px/1.4 var(--sans); letter-spacing: 0; color: var(--quiet); }
.ways summary::after { content: "+"; font-weight: 400; }
.ways [open] > summary::after { content: "−"; }
.ways details > :last-child { margin-bottom: 20px; }
.ways p + p { margin-top: 22px; }
.command + p { margin-top: 22px; }
.command { margin-top: 10px; display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 8px 14px; background: var(--night); color: #f4f6fa; border-radius: 8px; padding: 14px 14px 14px 18px; --ring: #8fa6ff; }
.command pre { margin: 0; padding: 0; border: 0; background: none; color: inherit; font: 14px/1.7 var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; }
.home .command .button { min-height: 44px; padding-inline: 14px; align-self: start; border-color: #8b94a5; color: inherit; font-size: 15px; }
.home .command .button:hover { background: #2a303c; border-color: #fff; }
.limits { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 9fr); gap: 16px 32px; margin-top: clamp(40px, 4vw, 64px); }
.limits ul { list-style: none; padding: 0; columns: 2; column-gap: clamp(28px, 4vw, 64px); }
.limits li { break-inside: avoid; padding-bottom: 16px; }

.foot { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px 32px; padding-block: 28px; font-size: 16px; }

@media (max-width: 1100px) {
  .reached { grid-template-columns: minmax(0, 1fr); }
  .deploy span { max-width: none; }
}
@media (max-width: 860px) {
  .home { font-size: 16px; }
  .nav { height: 68px; }
  .trial { min-height: calc(100svh - 68px - 30px); gap: 14px 0; padding-top: 0; }
  .home h1 { font-size: min(8vw, 34px); }
  .home .lead { font-size: 16.5px; line-height: 1.4; }
  .steps { padding-top: 14px; }
  .say, .own-head, .answers-head, .answers > .wrap, .found-head, .found li, .join, .ways, .limits { grid-template-columns: minmax(0, 1fr); }
  .say .lead > * { align-self: start; }
  .home br.wide { display: none; }
  .home .rule-text { font-size: min(21.5vw, 9.6svh); white-space: normal; }
  .pending { flex-wrap: wrap; align-content: start; }
  .pending .button { width: 100%; }
  .reached ul { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 8px 16px; }
  .live { margin: -4px 0 -4px -10px; padding: 4px 10px; }
  .witnesses dl > div, .own dl > div { grid-template-columns: minmax(0, 1fr); }
  .own dd { margin-top: 8px; }
  .limits ul { columns: 1; }
  .found li { gap: 18px; }
  .found .behind { margin-left: 4px; }
  .decide { min-height: 152px; align-content: center; }
}
@media (max-width: 640px) { .home .nav .wide { display: none; } }
@media (max-width: 480px) { .home .nav a[href="/sign-in"] { display: none; } }
@media (max-width: 380px) { .home { --gutter: 16px; } .nav .brand { font-size: 20px; gap: 7px; } .nav .brand svg { width: 25px; height: 25px; } .home .nav .button { padding-inline: 9px; font-size: 14px; } }

@media (prefers-reduced-motion: reduce) { :root { scroll-behavior: auto; } }
@media (prefers-reduced-motion: no-preference) { .answers b[data-when=approved] { animation: arrive .5s cubic-bezier(.2, 0, 0, 1); } }
@keyframes arrive { from { opacity: 0; translate: 0 .25em; } }
/* Approve: the new word slides into the place of the old one, and the rest of the page stays still. */
[data-change=approve]::view-transition-old(root) { display: none; }
[data-change=approve]::view-transition-new(root) { animation: none; }
[data-change=approve] .rule-text > :not([hidden]) :is(ins, b) { view-transition-name: word; }
[data-change=approve] .rule-text > :not([hidden]) i { view-transition-name: dot; }
[data-change=approve]::view-transition-group(*) { animation-duration: .6s; animation-timing-function: cubic-bezier(.3, 0, .1, 1); }
/* Deploy: the blue page opens over the white one, from the button. */
[data-change=deploy]::view-transition-old(root) { animation: none; }
[data-change=deploy]::view-transition-new(root) { animation: flood 1.1s cubic-bezier(.5, 0, .15, 1); mix-blend-mode: normal; }
@keyframes flood { from { clip-path: circle(0 at var(--x) var(--y)); } to { clip-path: circle(150vmax at var(--x) var(--y)); } }
`;
