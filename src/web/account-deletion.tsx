// The pages and the email with which a person deletes their own account (RULARK-218).
import { blockedText, DELETION_LINK_HOURS, type DeletionPlan } from "../core/account-deletion";
import { HiddenFields, Icon, SinglePage } from "./layout";
import type { Email } from "./invite-email";

const list = (names: string[]) => new Intl.ListFormat("en").format(names);

// What goes and what stays, before the person asks for the link and again before they press the button.
// A blocked person cannot open a space, so they are not sent to download one.
function Consequences({ erased, left, kept, blocked }: DeletionPlan & { blocked?: boolean }) {
  return (
    <>
      <h2>Erased</h2>
      <ul>
        <li>Your name, email addresses and sign-ins</li>
        <li>The access of your agents</li>
        <li>Your memberships, roles and the invites you made</li>
        {erased.length > 0 && <li>Everything in {list(erased)}, where you are the only member</li>}
      </ul>
      <h2>Stays</h2>
      <p>
        Your GitHub login on what you did {left.length > 0 ? `in ${list(left)}` : "in a space that other people are in"}, such as the Rules you approved. It also stays in any space you were in before.
      </p>
      {kept.length > 0 && <p>Everything in {list(kept)}, which the operator blocked.</p>}
      <p>
        This cannot be undone. To keep a copy, <a href="/account/data.json">download your data</a>
        {erased.length > 0 && !blocked && (
          <>
            {" "}
            and <a href="/settings/space">download each space</a>
          </>
        )}{" "}
        first.
      </p>
    </>
  );
}

function Refused({ message }: { message: string }) {
  return (
    <div class="message refused" role="alert" tabindex={-1} autofocus>
      <Icon name="refused" />
      <p>{message}</p>
    </div>
  );
}

const Back = () => (
  <p>
    <a href="/account">Back to your data</a>
  </p>
);

export function DeleteAccountPage({ plan, canEmail, refused, blocked }: { plan: DeletionPlan; canEmail: boolean; refused?: string; blocked?: boolean }) {
  const waits = plan.blocking.length > 0 ? blockedText(plan.blocking) : undefined;
  return (
    <SinglePage title="Delete your account">
      {(refused ?? waits) && <Refused message={(refused ?? waits)!} />}
      {!waits && (
        <>
          <Consequences {...plan} blocked={blocked} />
          {canEmail ? (
            <form method="post" action="/account/delete">
              <button type="submit" class="button">
                Email me the link to delete my account
              </button>
            </form>
          ) : (
            <p>This Rulark cannot send email, so it cannot confirm that you want this. Ask its maintainer to set up email.</p>
          )}
        </>
      )}
      <Back />
    </SinglePage>
  );
}

export function ConfirmDeletionPage({ plan, token, blocked }: { plan: DeletionPlan; token: string; blocked?: boolean }) {
  return (
    <SinglePage title="Delete your account" heading="Delete your account now?">
      <Consequences {...plan} blocked={blocked} />
      <form method="post" action="/account/delete/confirm">
        <HiddenFields fields={{ token }} />
        <button type="submit" class="button">
          Delete my account
        </button>
      </form>
      <Back />
    </SinglePage>
  );
}

export function DeletionLinkSentPage({ email }: { email: string }) {
  return (
    <SinglePage title="Check your email">
      <p role="status" tabindex={-1} autofocus>
        Rulark sent a link to {email}. Open it and press the button there. It works once, for {DELETION_LINK_HOURS} hour. Nothing is erased until then.
      </p>
      <Back />
    </SinglePage>
  );
}

export function deletionEmail({ to, login, link }: { to: string; login: string; link: string }): Email {
  const asked = `Someone signed in to Rulark as ${login} asked to delete that account.`;
  const open = `The link works once, for ${DELETION_LINK_HOURS} hour. Nothing is erased until you open it and press the button.`;
  const ignore = "If you did not ask for this, ignore this email.";
  return {
    to,
    subject: "Delete your Rulark account",
    text: [asked, `Delete the account: ${link}`, open, ignore].join("\n\n"),
    html: `<!DOCTYPE html>${(
      <html lang="en">
        <body style="font-family: sans-serif; font-size: 16px; line-height: 1.5">
          <p>{asked}</p>
          <p>
            <a href={link}>Delete the account</a>
          </p>
          <p>{open}</p>
          <p>{ignore}</p>
        </body>
      </html>
    )}`,
  };
}
