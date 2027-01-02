import { raw } from "hono/html";
import type { MiddlewareHandler } from "hono";
import type { Child, PropsWithChildren } from "hono/jsx";
import type { RolesIn } from "../core/access";
import { openView, type Preferences, type PreferenceStore } from "../core/preferences";
import type { Origin } from "../core/rules";
import type { SpaceRef } from "../core/reach";
import { FrozenNotice } from "./deletion-pages";
import { type Filter, filterFields } from "./rule-index";
import { pageScript, headScript } from "./script";
import { css } from "./styles";

// Who uses the page; canSignOut is false on the local entries, which have no sign-in.
export interface Viewer {
  login: string;
  canSignOut: boolean;
  // What the person can do in the space on the page.
  rolesIn: RolesIn;
  // The space on the page.
  spaceId: number;
  // Set while the deletion of that space is scheduled.
  deletesAt: Date | null;
  // All the spaces of the person. None on the local entries.
  spaces: SpaceRef[];
  preferences: Preferences;
}

// What the page says of the theme and the dates a person chose. A theme not chosen is not said.
const themeOf = ({ theme }: Preferences) => theme && (theme === "system" ? "" : theme);
const datesOf = ({ dateFormat = "english" }: Preferences) => dateFormat;

// For a signed-in person: names the account on the page, so that the browser keeps nothing of someone else, and gives a
// page that was made without their preferences the theme and dates they chose.
export function withAccount(store: PreferenceStore): MiddlewareHandler<{ Variables: { person: { userId: string | null } } }> {
  return async (c, next) => {
    await next();
    const { userId } = c.get("person");
    if (userId === null || !c.res.headers.get("content-type")?.startsWith("text/html")) return;
    let html = await c.res.text();
    if (html.includes('<html lang="en">')) {
      const preferences = await store.read(userId);
      const theme = themeOf(preferences);
      html = html.replace('<html lang="en">', `<html lang="en"${theme === undefined ? "" : ` data-theme="${theme}"`} data-dates="${datesOf(preferences)}">`);
    }
    c.res = new Response(html.replace('<html lang="en"', `<html lang="en" data-owner="${userId}"`), c.res);
  };
}

// preferences: the ones of who reads the page. The script keeps the theme and the dates of the last page that had them,
// for the pages that are not anyone's.
export function Document({ title, preferences, children }: { title: string; preferences?: Preferences; children: Child }) {
  return (
    <>
      {raw("<!DOCTYPE html>")}
      <html lang="en" data-theme={preferences && themeOf(preferences)} data-dates={preferences && datesOf(preferences)} data-change-view={preferences && openView(preferences)}>
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{title} · Rulark</title>
          <script>{raw(headScript)}</script>
          <style>{raw(css)}</style>
        </head>
        <body>
          {children}
          <script>{raw(pageScript)}</script>
        </body>
      </html>
    </>
  );
}

export function Brand({ label = "Rulark alpha: all Rules" }: { label?: string }) {
  return (
    <a class="brand" href="/" aria-label={label}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
        <path d="M6 3H2.5v18H6M18 3h3.5v18H18" stroke="var(--accent)" />
        <path d="M8 18v-7.5L12 6l4 4.5V18" />
      </svg>
      <span class="name">Rulark</span>{" "}
      <span class="stage">alpha</span>
    </a>
  );
}

// In a new tab, so that what the person was typing stays.
export function DocsLink() {
  return (
    <a class="docs" href="/docs" target="_blank" rel="noopener">
      Docs<span class="hidden-text"> (opens in a new tab)</span>
    </a>
  );
}

// space: where the Settings link leads. here: the page is one of its Settings.
export function TopBar({ viewer, filter, space, here }: { viewer: Pick<Viewer, "login" | "canSignOut" | "spaces">; filter: Filter; space: number; here?: boolean }) {
  const nameOf = (id: number) => viewer.spaces.find((s) => s.id === id)?.name;
  return (
    <header class="top">
      <Brand />
      {viewer.spaces.length > 1 && <span class="space-name soft">{nameOf(space)}</span>}
      <form class="find" role="search" method="get" action="/">
        <input type="search" name="q" value={filter.text} aria-label="Find by id, text or Area" placeholder="Find by id, text or Area" autocomplete="off" />
        <HiddenFields fields={filterFields({ ...filter, text: "" })} />
        <p id="found" class="hidden-text" aria-live="polite"></p>
      </form>
      <DocsLink />
      <a class="settings" href={`/settings?space=${space}`} aria-current={here ? "true" : undefined}>
        Settings
      </a>
      <details class="menu">
        <summary>
          <span class="login">{viewer.login}</span>
          <span class="hidden-text">Your account</span>
          <Icon name="chevron" />
        </summary>
        <div>
          <p class="soft">
            {viewer.canSignOut ? "Signed in as" : "You act as"} {viewer.login}
          </p>
          {viewer.canSignOut && <a href="/account">Your data</a>}
          {/* On a narrow screen, where the bar has no room for it. */}
          <DocsLink />
          {viewer.spaces.length > 0 && <p class="soft">Space: {nameOf(space)}</p>}
          {viewer.canSignOut && (
            <>
              {viewer.spaces
                .filter((other) => other.id !== space)
                .map((other) => (
                  <form method="post" action={`/spaces/${other.id}/switch`}>
                    <button type="submit" class="button small">
                      Switch to {other.name}
                    </button>
                  </form>
                ))}
              <a href="/spaces/new">New space</a>
            </>
          )}
          {viewer.canSignOut && <a href="/agents">Agents</a>}
          <a href="/preferences">Preferences</a>
          {viewer.canSignOut && (
            <form method="post" action="/sign-out">
              <button type="submit" class="button small">
                Sign out
              </button>
            </form>
          )}
        </div>
      </details>
    </header>
  );
}

// The page with the list of Rules beside the open one. reading: the person opened this Rule, so on a narrow screen it
// takes the place of the list. hasRule: a Rule shows in the pane beside the list.
export function RulesLayout(props: { title: string; viewer: Viewer; filter: Filter; reading: boolean; hasRule: boolean; home?: boolean; children: Child }) {
  const { title, viewer, filter, reading, hasRule, home, children } = props;
  return (
    <Document title={title} preferences={viewer.preferences}>
      <div class="app">
        {hasRule && (
          <a class="skip" href="#rule">
            Skip to the Rule
          </a>
        )}
        <TopBar viewer={viewer} filter={filter} space={viewer.spaceId} />
        {viewer.deletesAt && <FrozenNotice space={viewer.spaceId} deletesAt={viewer.deletesAt} />}
        <main class={`split ${home ? "home" : reading ? "reading" : "listing"}`}>{children}</main>
      </div>
    </Document>
  );
}

// One message or question on a page of its own: sign-in, consent and errors.
export function SinglePage({ title, heading = title, preferences, children }: { title: string; heading?: Child; preferences?: Preferences; children: Child }) {
  return (
    <Document title={title} preferences={preferences}>
      <header class="top">
        <Brand />
      </header>
      <main class="page">
        <h1>{heading}</h1>
        {children}
      </main>
      {/* At the foot, so that it does not come between a message and the way home. */}
      <footer class="page-foot">
        <DocsLink />
      </footer>
    </Document>
  );
}

export function MessagePage({ title, message, ruleId }: { title: string; message: string; ruleId?: string }) {
  return (
    <SinglePage title={title}>
      <p>{message}</p>
      <p>
        {ruleId && (
          <>
            <a href={`/rules/${ruleId}`}>Open {ruleId}</a> ·{" "}
          </>
        )}
        <a href="/">All Rules</a>
      </p>
    </SinglePage>
  );
}

// The outcome of a form that leaves no other page to go back to. Reloading it opens the list instead of sending the form again.
export function OutcomePage({ title, message, refused = false }: { title: string; message: string; refused?: boolean }) {
  return (
    <SinglePage title={title}>
      <div class={refused ? "message refused" : "message"} role="status" tabindex={-1} autofocus data-url="/">
        <Icon name={refused ? "refused" : "done"} />
        <p>{message}</p>
      </div>
      <p>
        <a href="/">All Rules</a>
      </p>
    </SinglePage>
  );
}

// Why the operator refuses a signed-in person, or a space, with the way out. After a form, it is announced.
export function RefusalPage({ title, message, sent, children }: PropsWithChildren<{ title: string; message: string; sent: boolean }>) {
  return (
    <SinglePage title={title}>
      <div class="message refused" {...(sent && { role: "status", tabindex: -1, autofocus: true })}>
        <Icon name="refused" />
        <p>{message}</p>
      </div>
      {children}
      <form method="post" action="/sign-out">
        <button type="submit" class="button">
          Sign out
        </button>
      </form>
    </SinglePage>
  );
}

export function HiddenFields({ fields }: { fields: Record<string, string> }) {
  return (
    <>
      {Object.entries(fields).map(([name, value]) => (
        <input type="hidden" name={name} value={value} />
      ))}
    </>
  );
}

// The server writes UTC; the script turns it into the reader's time zone.
export function Time({ at }: { at: Date }) {
  return <time datetime={at.toISOString()}>{at.toISOString().slice(0, 16).replace("T", " ")} UTC</time>;
}

const iconPaths = {
  person: (
    <>
      <circle cx="8" cy="5" r="2.8" />
      <path d="M2.5 14c.6-3 2.8-4.3 5.5-4.3s4.9 1.3 5.5 4.3" />
    </>
  ),
  agent: (
    <>
      <rect x="3" y="5" width="10" height="8" rx="2" />
      <path d="M8 5V2.5M6 9h.01M10 9h.01" />
    </>
  ),
  unrecorded: <circle cx="8" cy="8" r="5.5" stroke-dasharray="2 2" />,
  new: <circle cx="8" cy="8" r="5.5" />,
  change: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <path d="M8 2.5a5.5 5.5 0 0 1 0 11z" fill="currentColor" />
    </>
  ),
  "in-effect": <circle cx="8" cy="8" r="5.5" fill="currentColor" />,
  icebox: <path d="M8 2v12M2.8 5l10.4 6M13.2 5 2.8 11" />,
  archived: <path d="M2.5 3.5h11v3h-11zM3.5 6.5v6.5h9V6.5M6.5 9h3" />,
  question: <path d="M2.5 3.5h11v7.5H8l-3 2.5V11H2.5z" />,
  refine: <path d="M4 14.5v-13M4 2.5h8.5L10.5 5.5l2 3H4" />,
  chevron: <path d="m6 4 4 4-4 4" />,
  done: <path d="m3 8.5 3.2 3.2L13 5" />,
  outdated: <path d="M8 4.5V8l2.5 1.5M8 2.5a5.5 5.5 0 1 1-5.2 3.7M2.5 2.8v3.4h3.4" />,
  refused: <path d="M8 2 14.5 13.5h-13zM8 6.5v3M8 11.6v.1" />,
  build: <path d="M5.5 4 2 8l3.5 4M10.5 4 14 8l-3.5 4" />,
  "low-impact": <path d="M8 3v10M3.5 8.5 8 13l4.5-4.5" />,
};
export type IconName = keyof typeof iconPaths;

// How an action came, after the name of who did it (by). The web app is where only the person acts. Over MCP their agent does,
// and why it did is only what the agent declared, so it is worded as that.
export function Via({ via, by }: { via: Origin | null; by: string | null }) {
  const [icon, text] =
    via === null
      ? (["unrecorded", "Origin not recorded"] as const)
      : via === "web"
        ? (["person", "In the web app"] as const)
        : (["agent", `Agent · says ${{ asked: `${by} asked`, step: "it was a step of a request", unasked: "nobody asked" }[via]}`] as const);
  return (
    <span class={`via ${via ?? "unrecorded"}`}>
      <Icon name={icon} />
      {text}
    </span>
  );
}

export function Icon({ name, class: extra = "" }: { name: IconName; class?: string }) {
  return (
    <svg class={`icon ${extra}`} viewBox="0 0 16 16" aria-hidden="true">
      {iconPaths[name]}
    </svg>
  );
}
