// The home page, on top of the styles of the app, whose screens it shows.
//
// Its one device is the pair of brackets of Rulark's symbol. They stand around what holds (.held), and close on it as
// it scrolls into view. Without scroll-driven animations, or for who prefers less motion, they are simply there.
export const homeCss = `
:root { color-scheme: dark; }
.home { font-size: 17px; line-height: 1.55; overflow-x: clip; overflow-wrap: break-word; }
.wrap { width: min(1560px, 100%); margin-inline: auto; padding-inline: clamp(20px, 4vw, 64px); }
.home h2 { font: 500 clamp(28px, 3.4vw, 52px)/1.06 var(--title); letter-spacing: -.035em; text-wrap: balance; }
.lead { font-size: clamp(19px, 1.7vw, 25px); line-height: 1.4; max-width: 30em; text-wrap: pretty; }
.home .button:not(.small) { min-height: 52px; padding-inline: 24px; font-size: 17px; }

.black { background: var(--canvas); }
.paper { color-scheme: light; background: #f4f6fa; color: var(--ink); }
.blue { background: #274bdb; color: #fff; --soft: #dbe2ff; --ink: #fff; --edge: #aebcf7; --accent: #fff; --on-accent: #1a2f8f; --link: #fff; }
.blue ::selection { background: #fff; color: #1a2f8f; }

.held { position: relative; --bracket: var(--accent); --thick: .075em; --reach: .2em; }
.held::before, .held::after { content: ""; position: absolute; top: var(--top, 0); bottom: var(--bottom, 0); width: var(--reach); border: var(--thick) solid var(--bracket); }
.held::before { left: 0; border-right: 0; }
.held::after { right: 0; border-left: 0; }
span.held { display: inline-block; white-space: nowrap; padding-inline: .3em .38em; --top: .02em; --bottom: -.02em; }

.nav { display: flex; align-items: center; justify-content: space-between; height: 80px; }
.nav .brand { font-size: 23px; }
.nav .brand svg { width: 29px; height: 29px; }
@media (max-width: 360px) { .nav .brand { font-size: 19px; } .nav .brand svg { width: 24px; height: 24px; } }
:is(.nav, .foot) nav { display: flex; flex-wrap: wrap; gap: 0 clamp(16px, 2.4vw, 36px); }
:is(.nav, .foot) nav a { color: inherit; text-decoration: none; font-size: 16px; padding-block: 10px; }
:is(.nav, .foot) nav a:hover { text-decoration: underline; text-underline-offset: 4px; }
.foot { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 32px; padding-block: 32px; font-size: 16px; }
.foot nav { margin-left: auto; }

.opening { padding-top: clamp(28px, 3vw, 56px); }
.opening h1:not(.rule) { margin-left: -.045em; font: 500 min(13.6vw, 212px)/.93 var(--title); letter-spacing: -.055em; }
.line { display: block; white-space: nowrap; }
.opening h1 .held { margin-left: .02em; }
.intro { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 28px 48px; align-items: center; margin-top: clamp(32px, 3.4vw, 56px); }
.stage-note { margin-top: 12px; }
.start-links { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.code-link { color: inherit; text-underline-offset: 4px; padding: 12px 8px; }
.screen { margin-top: clamp(56px, 7vw, 120px); padding: clamp(20px, 2.4vw, 40px) clamp(20px, 3.4vw, 56px); --thick: clamp(8px, 1.1vw, 18px); --reach: clamp(28px, 4vw, 64px); }
.screen > div { display: grid; grid-template-columns: minmax(300px, 380px) minmax(0, 1fr); min-height: min(660px, 74vh); font-size: 16px; line-height: 1.5; background: var(--canvas); position: relative; z-index: 1; }
/* The open Rule sets the height, so that it shows whole; the list is cut at that height. */
.screen .index { overflow: hidden; contain: size; }
.open-rule { padding: 32px clamp(24px, 3.4vw, 56px); overflow: hidden; }
.open-rule h1.rule { font-size: clamp(22px, 2.1vw, 32px); line-height: 1.3; }
.screen .group > h2 { font: 600 14px/1.4 var(--sans); letter-spacing: 0; }
.screen h2.label { font: 500 14px/1.4 var(--sans); letter-spacing: 0; }
.screen .history { display: none; }

/* A question fills the screen like a poster: what the others say stays small, and Rulark's answer is the image. */
#how { padding-top: clamp(64px, 8vw, 140px); }
.poster { padding-block: clamp(56px, 6.4vw, 112px) clamp(64px, 7.4vw, 128px); overflow-x: clip; }
.poster > .wrap { display: grid; grid-template-columns: minmax(0, 6fr) minmax(0, 6fr); gap: clamp(40px, 5vw, 88px) clamp(24px, 4vw, 64px); }
.poster h2 { max-width: 13em; }
.poster dl { display: contents; }
.poster dt { font-size: 16px; color: var(--soft); margin-bottom: 6px; }
.poster dd { margin: 0; }
.poster b { font-weight: inherit; }
.poster:not(.verdict) > .wrap { grid-template-columns: minmax(0, 6fr) minmax(0, 3fr) minmax(0, 3fr); }
.rulark-says { grid-column: 1 / -1; }
.rulark-says dt { color: inherit; font-weight: 600; margin-bottom: clamp(16px, 1.8vw, 28px); }

.verdict { padding-block: clamp(48px, 4.6vw, 80px) clamp(56px, 5vw, 88px); }
.verdict > .wrap { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); row-gap: clamp(32px, 3.2vw, 56px); }
.verdict h2 { grid-column: 1 / -1; }
.verdict dd b { display: block; white-space: nowrap; font: 300 clamp(40px, 6.6vw, 106px)/1 var(--title); letter-spacing: -.05em; margin: 0 0 14px -.04em; }
.verdict .rulark-says b { font: 700 min(17.4vw, 284px)/.92 var(--title); letter-spacing: -.06em; margin: 0 0 clamp(24px, 2.6vw, 44px); }
.verdict .rulark-says p { font: 500 clamp(22px, 2.2vw, 34px)/1.25 var(--title); letter-spacing: -.02em; text-wrap: pretty; }
.verdict .marks { font-size: clamp(16px, 1.3vw, 20px); gap: 4px 28px; margin-top: 18px; }
.verdict .marks .icon { width: 20px; height: 20px; }

.change { padding: clamp(14px, 1.4vw, 26px) clamp(28px, 4.6vw, 84px); font: 500 clamp(33px, 6.1vw, 104px)/1.16 var(--title); letter-spacing: -.045em; --thick: clamp(8px, 1.1vw, 18px); --reach: clamp(18px, 3vw, 52px); }
/* The thin line and the underline stay without the backgrounds: in forced colors, and before the thick line is drawn. */
.change del { color: var(--soft); text-decoration: line-through .03em currentColor; background: linear-gradient(var(--ink), var(--ink)) no-repeat 0 56% / 100% .07em; }
.change ins { background: linear-gradient(var(--accent), var(--accent)) no-repeat 0 60% / 100% 1.04em; color: #fff; text-decoration: underline .04em currentColor; text-underline-offset: .09em; border-radius: 0; padding-inline: .1em; box-decoration-break: clone; -webkit-box-decoration-break: clone; }
.change + .why { margin: clamp(24px, 2.6vw, 44px) 0 0 clamp(28px, 4.6vw, 84px); font-size: clamp(18px, 1.5vw, 23px); max-width: 44em; }

.people { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 24px; padding: clamp(18px, 2vw, 36px) clamp(28px, 4.6vw, 84px) clamp(24px, 2.6vw, 44px); font: 500 clamp(20px, 2vw, 32px)/1.25 var(--title); letter-spacing: -.02em; --thick: clamp(8px, 1.1vw, 18px); --reach: clamp(18px, 3vw, 52px); }
.people b { display: block; font: 700 min(15.2vw, 236px)/.95 var(--title); letter-spacing: -.06em; margin: 0 0 .1em -.04em; }

.versions { display: flex; justify-content: space-between; align-items: baseline; font: 700 min(20vw, 324px)/1 var(--title); letter-spacing: -.06em; color: #9db0f8; }
.versions .held { color: #fff; }
.statement { margin-top: clamp(28px, 3vw, 52px); font: 500 clamp(24px, 3vw, 48px)/1.16 var(--title); letter-spacing: -.03em; max-width: 24em; text-wrap: pretty; }

.proofs { padding-block: clamp(72px, 8vw, 144px) clamp(48px, 5vw, 80px); }
.proofs h2 { max-width: 15em; }
.proofs dl { margin: clamp(40px, 5vw, 80px) 0 0; }
.proofs dl > div { display: grid; grid-template-columns: minmax(0, 6fr) minmax(0, 4fr) minmax(0, 3fr); gap: 8px 40px; align-items: center; padding-block: clamp(16px, 1.6vw, 28px); border-top: 2px solid var(--ink); }
.proofs dt { font: 500 clamp(48px, 8.4vw, 140px)/1 var(--title); letter-spacing: -.055em; margin-left: -.04em; }
.proofs div:last-child > dt { font-weight: 300; color: var(--soft); }
.proofs dd { margin: 0; text-wrap: pretty; }
.proofs code { font: 14px/1.5 var(--mono); }
.sample { font-size: 15px; border-top: 2px solid var(--ink); padding-top: 16px; }

.two-parts { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: 40px clamp(28px, 5vw, 88px); padding-block: clamp(56px, 7vw, 120px); }
.two-parts h2 { font-size: clamp(26px, 2.5vw, 40px); }
.two-parts :is(p, ul) { margin-top: 18px; max-width: 36em; }
.two-parts ul { padding-left: 20px; display: grid; gap: 10px; }
.code { margin: 0; align-self: start; padding: 28px; border-radius: 8px; background: var(--surface); font: 14px/1.75 var(--mono); white-space: pre-wrap; overflow-wrap: anywhere; }

.cloud { padding-block: clamp(72px, 9vw, 160px); }
.cloud h2 { font-size: min(11vw, 172px); line-height: .94; letter-spacing: -.055em; margin-left: -.04em; }
.cloud .lead { margin-top: clamp(24px, 2.6vw, 44px); }
.cloud .who { margin-top: 10px; max-width: 40em; }
.cloud ol { list-style: none; padding: 0; margin-top: clamp(48px, 5vw, 88px); display: grid; grid-template-columns: minmax(0, 4fr) minmax(0, 6fr) minmax(0, 5fr); gap: 40px clamp(24px, 4vw, 72px); }
.cloud h3 { font: 500 clamp(24px, 2vw, 32px)/1.2 var(--title); letter-spacing: -.025em; }
.cloud li p { margin-top: 10px; }
.cloud form { margin-top: 20px; }
.cloud .code { margin-top: 14px; padding: 20px; background: #0d0f14; color: #f4f6fa; }

@media (max-width: 900px) {
  .intro, .screen > div, .proofs dl > div { grid-template-columns: minmax(0, 1fr); }
  .poster:not(.verdict) > .wrap { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .poster h2 { grid-column: 1 / -1; }
  .screen > div { min-height: 0; }
  .screen { padding: 16px 20px; --reach: 24px; }
  .open-rule { padding: 12px 4px; }
  .screen :is(.index, .columns) { display: none; }
}
@media (max-width: 800px) {
  .cloud ol, .two-parts { grid-template-columns: minmax(0, 1fr); }
  .nav { height: 64px; }
  .nav .wide { display: none; }
  .foot nav { margin-left: 0; }
  .code { font-size: 12.5px; padding: 18px; }
}
@media (max-width: 600px) {
  .verdict .rulark-says b { font-size: 18.8vw; }
  .people { flex-direction: column; }
  .people b { font-size: 24vw; }
  .people span + span { align-self: end; text-align: right; }
  .change { font-size: 9.6vw; padding-inline: 24px; }
  .change + .why { margin-left: 24px; }
  .start-links .button { width: 100%; }
  .code-link { padding-inline: 0; }
}

@media (prefers-reduced-motion: no-preference) {
  html { scroll-behavior: smooth; }
  .held { --from: 45vw; }
  .opening h1 .held { --from: .9em; }
  .opening h1 .held::before { animation: close-left 1.1s cubic-bezier(.16, 1, .3, 1) backwards; }
  .opening h1 .held::after { animation: close-right 1.1s cubic-bezier(.16, 1, .3, 1) backwards; }
  @supports (animation-timeline: view()) {
    .poster .held { view-timeline: --held; }
    .poster .held::before, .poster .held::after { animation: close-left cubic-bezier(.3, 0, .2, 1) both; animation-timeline: --held; animation-range: entry 0% cover 36%; }
    .poster .held::after { animation-name: close-right; }
    .change del { animation: strike linear both; animation-timeline: --held; animation-range: cover 22% cover 38%; }
    /* The screen opens from the middle, with the brackets at its edges. */
    .screen { view-timeline: --screen; }
    .screen::before, .screen::after { --from: -24vw; animation: close-left cubic-bezier(.3, 0, .2, 1) both; animation-timeline: --screen; animation-range: entry 0% entry 90%; }
    .screen::after { animation-name: close-right; }
    .screen > div { animation: open cubic-bezier(.3, 0, .2, 1) both; animation-timeline: --screen; animation-range: entry 0% entry 90%; }
  }
}
@keyframes close-left { from { transform: translateX(calc(-1 * var(--from))); } }
@keyframes close-right { from { transform: translateX(var(--from)); } }
@keyframes strike { from { background-size: 0 .07em; } }
@keyframes open { from { clip-path: inset(0 24vw); } to { clip-path: inset(0); } }
`;
