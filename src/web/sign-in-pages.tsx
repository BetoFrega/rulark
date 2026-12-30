import { HiddenFields, Icon, SinglePage } from "./layout";

const notices = {
  failed: "GitHub did not complete the sign-in, so you are not signed in. Try again.",
  deleted: "Your account was deleted.",
  unsaved: "Your session ended before Rulark could save. Nothing was changed. Sign in, then send it again.",
};

// oauthQuery is the signed authorization request an MCP client started, carried through sign-in (ADR 0003).
// next is the page of Rulark the person goes to after signing in.
export function SignInPage({ oauthQuery, next, notice }: { oauthQuery: string | undefined; next: string; notice: keyof typeof notices | undefined }) {
  return (
    <SinglePage title="Sign in" heading="Sign in to Rulark">
      {notice && (
        <div class={notice === "deleted" ? "message" : "message refused"} role={notice === "deleted" ? "status" : "alert"}>
          <Icon name={notice === "deleted" ? "done" : "refused"} />
          <p>{notices[notice]}</p>
        </div>
      )}
      <p>Rulark keeps a product's Rules. People approve them here, and coding agents read them.</p>
      <form method="post" action="/sign-in/github">
        <HiddenFields fields={{ ...(oauthQuery && { oauth_query: oauthQuery }), next }} />
        <button type="submit" class="button main">
          Sign in with GitHub
        </button>
      </form>
      <p class="soft">Only the GitHub accounts on this Rulark's allowlist get in.</p>
    </SinglePage>
  );
}

export function NotAllowedPage({ next }: { next: string }) {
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
    </SinglePage>
  );
}

export function NoSpacePage({ login, message }: { login: string; message: string }) {
  return (
    <SinglePage title="No space" heading="You are not in any space">
      <p>{message}</p>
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

export function ConsentPage({ clientName, redirectHost, login, oauthQuery }: { clientName: string; redirectHost: string; login: string; oauthQuery: string }) {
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
          <h2>It can</h2>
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
      <form method="post" action="/consent">
        <input type="hidden" name="oauth_query" value={oauthQuery} />
        <button type="submit" name="accept" value="true" class="button main">
          Allow {clientName}
        </button>
        <button type="submit" name="accept" value="false" class="button">
          Deny
        </button>
      </form>
    </SinglePage>
  );
}
