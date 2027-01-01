import type { Agent } from "../core/agents";
import type { SpaceRef } from "../core/reach";
import { HiddenFields, Icon, SinglePage, Time } from "./layout";

const notices = {
  failed: "GitHub did not complete the sign-in, so you are not signed in. Try again.",
  deleted: "Your account was deleted.",
  used: "This link was already used, or Rulark started again since. You are not signed in.",
  unsaved: "Your session ended before Rulark could save. Nothing was changed. Sign in, then send it again.",
};

// oauthQuery is the signed authorization request an MCP client started, carried through sign-in (ADR 0003).
// next is the page of Rulark the person goes to after signing in.
// link: this Rulark is on the person's own machine, where a link in the terminal signs them in.
export function SignInPage({ oauthQuery, next, notice, link }: { oauthQuery: string | undefined; next: string; notice: keyof typeof notices | undefined; link?: boolean }) {
  return (
    <SinglePage title="Sign in" heading="Sign in to Rulark">
      {notice && (
        <div class={notice === "deleted" ? "message" : "message refused"} role={notice === "deleted" ? "status" : "alert"} {...(notice === "deleted" && { tabindex: -1, autofocus: true })}>
          <Icon name={notice === "deleted" ? "done" : "refused"} />
          <p>{notices[notice]}</p>
        </div>
      )}
      <p>Rulark keeps a product's Rules. People approve them here, and coding agents read them.</p>
      {link ? (
        <p>Open the link that the terminal showed when Rulark started. It works once: if you already used it, stop Rulark and start it again for a new one.{oauthQuery && " Then connect your agent again, and authorize it."}</p>
      ) : (
        <>
          <form method="post" action="/sign-in/github">
            <HiddenFields fields={{ ...(oauthQuery && { oauth_query: oauthQuery }), next }} />
            <button type="submit" class="button main">
              Sign in with GitHub
            </button>
          </form>
          <p class="soft">Only the GitHub accounts on this Rulark's allowlist get in.</p>
        </>
      )}
    </SinglePage>
  );
}

export function NotAllowedPage({ next, waitlist }: { next: string; waitlist?: string }) {
  return (
    <SinglePage title="Not allowed" heading="This GitHub account cannot use this Rulark">
      <p>Your GitHub account is not on this Rulark's allowlist, so Rulark did not let you in.</p>
      <p>If you have another GitHub account that is on the list, sign in with that one. Otherwise, ask the maintainer of this Rulark to add yours.</p>
      <form method="post" action="/sign-in/github">
        <HiddenFields fields={{ account: "choose", next }} />
        <button type="submit" class="button main">
          Choose another GitHub account
        </button>
      </form>
      {waitlist && (
        <p>
          No account on the list? <a href={waitlist}>Join the waitlist</a>.
        </p>
      )}
    </SinglePage>
  );
}

const utc = (at: Date) => `${at.toISOString().slice(0, 16).replace("T", " ")} UTC`;

export function AgentsPage({ agents, canceled }: { agents: Agent[]; canceled?: string }) {
  return (
    <SinglePage title="Agents" heading="Agents you authorized">
      {canceled && (
        <div class="message" role="status" tabindex={-1} autofocus data-url="/agents">
          <p>The access of {canceled} is canceled. It is refused from its next call.</p>
        </div>
      )}
      {agents.length === 0 && <p>No app has access to your spaces. An app asks for it when you connect it to Rulark.</p>}
      {agents.map((agent) => (
        <section>
          <h2>{agent.name}</h2>
          <p>Uses: {agent.spaces.map((space) => space.name).join(", ") || "no space"}</p>
          <p class="soft">
            Allowed on <Time at={agent.since} />
          </p>
          <form method="post" action="/agents/cancel">
            <input type="hidden" name="agent" value={agent.clientId} />
            <button type="submit" class="button" aria-label={`Cancel the access of ${agent.name}, allowed on ${utc(agent.since)}`}>
              Cancel the access of {agent.name}
            </button>
          </form>
        </section>
      ))}
      <p class="soft">To change the spaces of an app, cancel its access and connect it again.</p>
      <p>
        <a href="/">All Rules</a>
      </p>
    </SinglePage>
  );
}

// withGitHub: false on one's own machine, where nobody else can invite the person and there is no other account to choose.
export function NoSpacePage({ login, message, withGitHub }: { login: string; message: string; withGitHub: boolean }) {
  if (!withGitHub) {
    return (
      <SinglePage title="Create a space" heading="Create a space">
        <p>A space holds your products and their Rules. Create one to start.</p>
        <div class="actions">
          <a class="button main" href="/spaces/new">
            Create a space
          </a>
        </div>
      </SinglePage>
    );
  }
  return (
    <SinglePage title="No space" heading="You are not in any space">
      <p>{message}</p>
      <p>
        <a href="/agents">Agents you authorized</a>
      </p>
      <p>You are signed in as {login}. If another GitHub account of yours is in a space, sign in with that one. Otherwise, ask someone who administers a space for an invite.</p>
      <p>
        You can also <a href="/spaces/new">create a space</a> of your own.
      </p>
      <p>
        <a href="/account">Your data</a>
      </p>
      <div class="actions">
        <form method="post" action="/sign-in/github">
          <HiddenFields fields={{ account: "choose", next: "/" }} />
          <button type="submit" class="button main">
            Choose another GitHub account
          </button>
        </form>
        <form method="post" action="/sign-out">
          <button type="submit" class="button">
            Sign out
          </button>
        </form>
      </div>
    </SinglePage>
  );
}

export function ConsentPage({ clientName, redirectHost, login, oauthQuery, spaces, unticked }: { clientName: string; redirectHost: string; login: string; oauthQuery: string; spaces: SpaceRef[]; unticked?: boolean }) {
  const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(redirectHost);
  return (
    <SinglePage title="Allow access" heading={`Allow ${clientName} to use Rulark?`}>
      <p>
        An app that calls itself {clientName} asks to use Rulark as you, {login}. Rulark cannot check that name, so allow it only if you just started this from that app.
      </p>
      <div class="where">
        Rulark sends the access to
        <b>{redirectHost}</b>
        <span class="soft">{local ? "An app on this computer" : "A site on the internet. Deny it if you do not know this address."}</span>
      </div>
      <div class="two">
        <div>
          <h2>In the spaces you tick, it can</h2>
          <ul>
            <li>Read every Rule</li>
            <li>Create Rules, and propose or withdraw changes</li>
            <li>Ask and answer questions</li>
            <li>Put Rules in the icebox or the archive</li>
            <li>Take and release Deltas, the approved changes to build</li>
          </ul>
        </div>
        <div>
          <h2>It cannot</h2>
          <ul>
            <li>Approve a Rule</li>
            <li>Sign in to GitHub as you</li>
          </ul>
        </div>
      </div>
      <form class="fields" method="post" action="/consent">
        <input type="hidden" name="oauth_query" value={oauthQuery} />
        {unticked && (
          <div class="message refused" role="alert" tabindex={-1} autofocus>
            <p>Tick at least one space, or deny the access.</p>
          </div>
        )}
        {spaces.length === 0 ? (
          <p>You are not in any space, so there is nothing this app could use.</p>
        ) : (
          <fieldset class="ticks">
            <legend>Spaces it can use</legend>
            {spaces.map((space) => (
              <label>
                <input type="checkbox" name="space" value={String(space.id)} />
                {space.name}
              </label>
            ))}
          </fieldset>
        )}
        <div class="send">
          {spaces.length > 0 && (
            <button type="submit" name="accept" value="true" class="button main">
              Allow {clientName}
            </button>
          )}
          <button type="submit" name="accept" value="false" class="button">
            Deny
          </button>
        </div>
      </form>
    </SinglePage>
  );
}
