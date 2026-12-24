// The home page, on top of the styles of the app, whose screens it shows. It is always dark.
export const homeCss = `
:root { color-scheme: dark; }
.home { font-size: 17px; line-height: 1.55; }
.wrap { width: min(1240px, 100%); margin-inline: auto; padding-inline: clamp(20px, 4vw, 48px); }
.home h2 { font: 500 clamp(26px, 3vw, 40px)/1.12 var(--title); letter-spacing: -.025em; text-wrap: balance; }
.lead { font-size: clamp(18px, 1.6vw, 21px); line-height: 1.45; max-width: 34em; text-wrap: pretty; }
.home .button { min-height: 48px; padding-inline: 22px; font-size: 16px; }

.nav { display: flex; align-items: center; justify-content: space-between; height: 72px; }
:is(.nav, .foot) nav { display: flex; flex-wrap: wrap; gap: 0 clamp(16px, 2.4vw, 32px); }
:is(.nav, .foot) nav a { color: inherit; text-decoration: none; font-size: 15px; padding-block: 10px; }
:is(.nav, .foot) nav a:hover { text-decoration: underline; text-underline-offset: 4px; }
.foot { display: flex; flex-wrap: wrap; align-items: center; gap: 12px 32px; padding-block: 32px; border-top: 1px solid var(--line); font-size: 15px; }
.foot nav { margin-left: auto; }

.opening { padding-top: clamp(40px, 6vw, 88px); }
.opening h1:not(.rule) { font: 500 clamp(44px, 8.6vw, 96px)/1.02 var(--title); letter-spacing: -.04em; max-width: 9em; text-wrap: balance; }
.intro { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 28px 48px; align-items: end; margin-top: 32px; }
.start-links { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.code-link { color: inherit; text-underline-offset: 4px; padding: 12px 8px; font-size: 16px; }
.frame { margin-top: clamp(40px, 5vw, 64px); border: 1px solid var(--edge); border-bottom: 0; border-radius: 12px 12px 0 0; overflow: hidden; height: min(560px, 70vh); font-size: 15px; line-height: 1.5; }
.frame > div { display: grid; grid-template-columns: 360px minmax(0, 1fr); height: 100%; }
.frame .index { overflow: hidden; }
.frame .screen { padding: 32px 40px; overflow: hidden; }
.frame .group > h2 { font: 600 14px/1.4 var(--sans); letter-spacing: 0; }
.frame h2.label { font: 500 14px/1.4 var(--sans); letter-spacing: 0; }
.frame .history { display: none; }

.questions-answered { border-top: 1px solid var(--edge); padding-top: clamp(24px, 3vw, 40px); }
.asked { padding-block: clamp(48px, 6vw, 88px); position: relative; }
.asked + .asked::before { content: ""; position: absolute; top: 0; left: 50%; width: 100vw; translate: -50%; border-top: 1px solid var(--line); }
.asked h2 { font-size: clamp(30px, 4.4vw, 56px); letter-spacing: -.032em; line-height: 1.06; max-width: 16em; }
.asked dl { margin: 36px 0 0; display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 3fr) minmax(0, 6fr); gap: 20px 40px; }
.asked dt { font-size: 15px; color: var(--soft); margin-bottom: 8px; }
.asked dd { margin: 0; max-width: 34em; }
.rulark-says { background: #274bdb; color: #fff; border-radius: 10px; padding: 22px 26px; --soft: #dbe2ff; --ink: #fff; --edge: #aebcf7; --tint: #1a2f8f; --accent: #fff; }
.rulark-says dt { color: #fff; font-weight: 600; }
.rulark-says .answer { font: 500 24px/1.3 var(--title); letter-spacing: -.015em; text-wrap: pretty; }
.rulark-says .rule { font: 500 21px/1.42 var(--sans); letter-spacing: -.011em; text-wrap: pretty; }
.rulark-says :is(.marks, .why) { font-size: 15px; margin-top: 12px; }
.sample { font-size: 14px; }

.proofs { padding-block: clamp(64px, 8vw, 112px); }
.proofs h2 { max-width: 15em; }
.proofs dl { margin: 40px 0 0; }
.proofs dl > div { display: grid; grid-template-columns: minmax(0, 3fr) minmax(0, 6fr) minmax(0, 5fr); gap: 8px 32px; align-items: baseline; padding-block: 22px; border-top: 1px solid var(--line); }
.proofs dt { font: 500 clamp(22px, 2vw, 28px)/1.2 var(--title); letter-spacing: -.02em; }
.proofs dd { margin: 0; }
.proofs code { font: 14px/1.5 var(--mono); }

.ruled { border-top: 1px solid var(--line); }
.two-parts { display: grid; grid-template-columns: minmax(0, 5fr) minmax(0, 7fr); gap: 40px clamp(28px, 5vw, 72px); padding-block: clamp(56px, 7vw, 96px); }
.two-parts h2 { font-size: clamp(22px, 2vw, 28px); }
.two-parts :is(p, ul) { margin-top: 16px; max-width: 38em; }
.two-parts ul { padding-left: 20px; display: grid; gap: 10px; }
.code { margin: 0; align-self: start; padding: 24px; border-radius: 8px; background: var(--surface); font: 14px/1.75 var(--mono); white-space: pre-wrap; }

.cloud { background: var(--selected); padding-block: clamp(64px, 8vw, 112px); }
.cloud .lead { margin-top: 16px; }
.cloud ol { list-style: none; padding: 0; margin-top: 48px; display: grid; grid-template-columns: minmax(0, 4fr) minmax(0, 6fr) minmax(0, 5fr); gap: 36px clamp(24px, 4vw, 56px); }
.cloud h3 { font: 500 22px/1.25 var(--title); letter-spacing: -.015em; }
.cloud li p { margin-top: 10px; }
.cloud form { margin-top: 18px; }
.cloud .code { margin-top: 12px; padding: 18px; background: var(--canvas); }
.cloud .who { margin-top: 44px; font-size: 16px; max-width: 40em; }

@media (max-width: 900px) {
  .intro, .asked dl, .frame > div { grid-template-columns: minmax(0, 1fr); }
  .frame { height: auto; }
  .frame .screen { padding: 20px 20px 28px; }
  .frame :is(.index, .columns) { display: none; }
}
@media (max-width: 800px) {
  .cloud ol, .two-parts, .proofs dl > div { grid-template-columns: minmax(0, 1fr); }
  .nav .wide { display: none; }
  .foot nav { margin-left: 0; }
  .code { font-size: 12.5px; padding: 18px; }
}
@media (max-width: 480px) {
  .start-links .button { width: 100%; }
  .code-link { padding-inline: 0; }
}
@media (prefers-reduced-motion: no-preference) { html { scroll-behavior: smooth; } }
`;
