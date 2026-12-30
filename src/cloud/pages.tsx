import { SinglePage } from "../web/layout";
import { LINK_HOURS } from "./email";
import type { TermsVersion } from "./terms";
import { COUNTS_AFTER_DAYS, type Waiting } from "./waitlist";

// What every page that asks for an address says (CLOUD-031).
function AddressUse() {
  return <p class="soft">Rulark Cloud stores this address and uses it to write to you about your access and about Rulark.</p>;
}

// The agreement a button gives. Absent when there is nothing to agree to.
export interface Agreeing {
  version: number;
}

// The button of its form names it with aria-describedby, so a screen reader says what the button agrees to.
function AgreeFields({ version }: { version: number }) {
  return (
    <>
      <input type="hidden" name="version" value={version} />
      <p class="soft" id="agreement">
        By choosing it you agree to the <a href="/terms">Terms of Service</a>. The <a href="/privacy">Privacy Notice</a> says what we keep.
      </p>
    </>
  );
}

// What a person can do without confirming or agreeing. signOut: the path that ends their visit; one who is signed in
// has an account too.
function WayOut({ signOut, leave }: { signOut: string; leave?: boolean }) {
  return (
    <>
      {leave && (
        <p>
          <a href="/waitlist/leave">Leave the waitlist</a>
        </p>
      )}
      {signOut === "/sign-out" && (
        <p>
          You can also <a href="/account">download your data or delete your account</a>.
        </p>
      )}
      <form method="post" action={signOut}>
        <button type="submit" class="button small">
          Sign out
        </button>
      </form>
    </>
  );
}

export function AgreePage({ next, agreeing, changes, signOut, leave }: { next: string; agreeing: Agreeing; changes?: string; signOut: string; leave?: boolean }) {
  return (
    <SinglePage title="Terms of Service" heading={changes === undefined ? "Before you continue" : "Our Terms of Service changed"}>
      {changes !== undefined && <p>What changed: {changes}</p>}
      <form method="post" action="/terms/agree">
        <input type="hidden" name="next" value={next} />
        <button type="submit" class="button main" aria-describedby="agreement">
          Agree and continue
        </button>
        <AgreeFields version={agreeing.version} />
      </form>
      <WayOut signOut={signOut} leave={leave} />
    </SinglePage>
  );
}

export function TermsPage({ title, shown, body }: { title: string; shown: TermsVersion; body: TermsVersion["terms"] }) {
  return (
    <SinglePage title={title}>
      <p class="soft">
        Version {shown.version}, in effect from {shown.effectiveOn}.
      </p>
      {body}
    </SinglePage>
  );
}

export function JoinPage({ failed }: { failed: boolean }) {
  return (
    <SinglePage title="Join the waitlist" heading="Join the Rulark Cloud waitlist">
      {failed && (
        <p class="message refused" role="alert" tabindex={-1} autofocus>
          GitHub did not confirm your account, so you are not on the waitlist. Try again.
        </p>
      )}
      <p>Rulark Cloud opens to people in groups. Join with your GitHub account to take a place in the queue.</p>
      <p>Rulark Cloud keeps your GitHub id and username, the date you joined, whose link you came from, the email address GitHub verified for you and the one you confirm next.</p>
      <AddressUse />
      <form method="post" action="/waitlist/join">
        <button type="submit" class="button main">
          Join with GitHub
        </button>
      </form>
      <p>
        Already let in? <a href="/sign-in">Sign in</a>.
      </p>
    </SinglePage>
  );
}

export function WaitingPage({ login, points, link, address }: { login: string; points: number; link: string; address: string }) {
  return (
    <SinglePage title="Waitlist" heading="You are on the waitlist">
      <p>
        Rulark Cloud lets people in by groups, mostly in queue order. You cannot use it yet. When you are let in, we email {address}. <a href="/email?next=/waitlist">Change address</a>
      </p>
      <h2>Move up</h2>
      <p>
        Each person who joins through your link moves you ahead. Only a GitHub account at least {COUNTS_AFTER_DAYS} days old with a public repository counts. {points === 0 ? "Nobody has counted yet." : points === 1 ? "1 person has counted so far." : `${points} people have counted so far.`}
      </p>
      <div class="fields">
        <label for="link">Your link</label>
        <input id="link" type="text" readonly value={link} />
      </div>
      <p>
        <a href="/waitlist/leave">Leave the waitlist</a>
      </p>
      <form method="post" action="/waitlist/sign-out">
        <p class="soft">Signed in with GitHub as {login}.</p>
        <button type="submit" class="button small">
          Sign out
        </button>
      </form>
    </SinglePage>
  );
}

export function LeavePage() {
  return (
    <SinglePage title="Leave the waitlist" heading="Leave the waitlist?">
      <p>Rulark Cloud erases your GitHub id and username, the date you joined, whose link you came from, your email addresses and your points. If you join again, you start with a new place.</p>
      <p>If we sent you a confirmation link in the last day, we keep your GitHub id with how many we sent and when, for up to two more days, so that leaving does not lift the daily limit.</p>
      <form method="post" action="/waitlist/leave">
        <button type="submit" class="button main">
          Leave and erase
        </button>
      </form>
      <p>
        <a href="/waitlist">Stay on the waitlist</a>
      </p>
    </SinglePage>
  );
}

export function InPage() {
  return (
    <SinglePage title="You are in" heading="You are in">
      <p>Sign in with the GitHub account you joined with.</p>
      <p>
        <a class="button main" href="/sign-in">
          Sign in
        </a>
      </p>
    </SinglePage>
  );
}

export interface EmailState {
  next: string;
  // The address GitHub verified, when it has one.
  github: string | null;
  confirmed: string | null;
  pending: string | null;
  canSend: boolean;
  // Whether the person is waiting, so they can leave before confirming any address.
  leave: boolean;
  problem?: string;
  // What the person typed, when it was refused.
  typed?: string;
  agreeing?: Agreeing;
  signOut: string;
}

export function EmailPage({ next, github, confirmed, pending, canSend, leave, problem, typed, agreeing, signOut }: EmailState) {
  return (
    <SinglePage title="Your email address" heading={pending ? "Open the link we sent you" : "Which email address should we use?"}>
      {problem && (
        <p class="message refused" id="problem" role="alert" tabindex={-1} autofocus>
          {problem}
        </p>
      )}
      {pending && (
        <p role="status" tabindex={-1} autofocus={!problem}>
          We sent a link to <b>{pending}</b>. Open it within {LINK_HOURS} hours to confirm the address. You can send it again or use another address below.
        </p>
      )}
      {confirmed && !pending && (
        <p>
          We write to <b>{confirmed}</b>. <a href={next}>Keep it</a>
        </p>
      )}
      {next === "/waitlist" && !confirmed && <p>You take your place on the waitlist once you confirm an address.</p>}
      <AddressUse />
      {github && github !== confirmed && (
        <form method="post" action="/email/accept">
          <input type="hidden" name="next" value={next} />
          <button type="submit" class="button main" aria-describedby={agreeing ? "agreement" : undefined}>
            {agreeing ? "Agree and use" : "Use"} {github}
          </button>
          {agreeing && <AgreeFields version={agreeing.version} />}
          <p class="soft">GitHub already verified it, so there is no link to open.</p>
        </form>
      )}
      {canSend && (
        <form class="fields" method="post" action="/email">
          <input type="hidden" name="next" value={next} />
          <label for="address">{github ? "Or another address" : "Email address"}</label>
          <input id="address" name="address" type="email" autocomplete="email" required value={typed ?? pending ?? ""} aria-invalid={typed !== undefined ? "true" : undefined} aria-describedby={typed !== undefined ? "problem" : undefined} />
          <div class="send">
            <button type="submit" class="button">
              Send me the link
            </button>
          </div>
        </form>
      )}
      <WayOut signOut={signOut} leave={leave} />
    </SinglePage>
  );
}

export function ConfirmPage({ address, token, next, version }: { address: string; token: string; next: string; version?: number }) {
  return (
    <SinglePage title="Confirm your address" heading="Confirm your email address">
      <AddressUse />
      <form method="post" action="/email/confirm">
        <input type="hidden" name="token" value={token} />
        <input type="hidden" name="next" value={next} />
        <button type="submit" class="button main" aria-describedby={version === undefined ? undefined : "agreement"}>
          {version === undefined ? "Confirm" : "Agree and confirm"} {address}
        </button>
        {version !== undefined && <AgreeFields version={version} />}
      </form>
    </SinglePage>
  );
}

export function Note({ title, message, href, label }: { title: string; message: string; href: string; label: string }) {
  return (
    <SinglePage title={title}>
      <p role="status" tabindex={-1} autofocus>
        {message}
      </p>
      <p>
        <a href={href}>{label}</a>
      </p>
    </SinglePage>
  );
}

export function OperatorPage({ waiting, result }: { waiting: Waiting[]; result?: string }) {
  return (
    <SinglePage title="Operator" heading={`Waitlist: ${waiting.length} waiting`}>
      {result && (
        <p class="message" role="status" tabindex={-1} autofocus>
          {result}
        </p>
      )}
      {waiting.length > 0 && (
        <form class="fields" method="post" action="/operator/next">
          <label for="count">How many of the first to let in</label>
          <input id="count" name="count" type="number" min="1" max={waiting.length} required />
          <div class="send">
            <button type="submit" class="button main">
              Review who
            </button>
          </div>
        </form>
      )}
      <ol>
        {waiting.map((w) => (
          <li>
            <form method="post" action="/operator/review">
              <p>
                <b>{w.githubLogin}</b>
                <br />
                <span class="soft">
                  {w.points} {w.points === 1 ? "point" : "points"}, joined {w.joinedAt.toISOString().slice(0, 10)}
                  {w.broughtBy && `, brought by ${w.broughtBy}`}
                </span>
              </p>
              <input type="hidden" name="id" value={w.githubId} />
              <button type="submit" class="button small" aria-label={`Let in ${w.githubLogin}`}>
                Let in
              </button>
            </form>
          </li>
        ))}
      </ol>
    </SinglePage>
  );
}

export function ReviewPage({ chosen }: { chosen: Waiting[] }) {
  return (
    <SinglePage title="Let in" heading={`Let in ${chosen.length} ${chosen.length === 1 ? "person" : "people"}?`}>
      <ul>
        {chosen.map((w) => (
          <li>{w.githubLogin}</li>
        ))}
      </ul>
      <p>Each gets an email saying they can sign in. This page cannot take it back.</p>
      <form method="post" action="/operator/let-in">
        {chosen.map((w) => (
          <input type="hidden" name="id" value={w.githubId} />
        ))}
        <button type="submit" class="button main">
          Let in {chosen.length} {chosen.length === 1 ? "person" : "people"}
        </button>{" "}
        <a href="/operator">Cancel</a>
      </form>
    </SinglePage>
  );
}
