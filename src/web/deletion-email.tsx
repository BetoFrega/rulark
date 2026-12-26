import { FROZEN_DAYS, LINK_HOURS, type LinkKind } from "../core/deletion";
import type { Email } from "./invite-email";

const once = `The link works once, for ${LINK_HOURS} hour, and only when you are signed in to Rulark. If you did not ask for this, do nothing.`;

// The link that confirms what an administrator asked for. The name of the space is the only text a user chose.
export function confirmDeletionEmail({ to, space, kind, link }: { to: string; space: string; kind: LinkKind; link: string }): Email {
  const asked =
    kind === "schedule"
      ? `You asked to delete the space ${space} on Rulark. Nothing changes until you confirm it. Then the space takes no changes for ${FROZEN_DAYS} days, and is erased.`
      : `You asked to delete the space ${space} on Rulark now, without waiting. Once you confirm it, everything in the space is erased and cannot be brought back.`;
  return email(to, `Confirm: delete the space ${space}${kind === "now" ? " now" : ""}`, [asked, once], { text: "Confirm the deletion", href: link });
}

// Tells everyone who administers the space, so one of them alone cannot erase the work of the others unseen.
export function scheduledDeletionEmail({ to, space, by, deletesAt, link }: { to: string; space: string; by: string; deletesAt: Date; link: string }): Email {
  const date = deletesAt.toISOString().slice(0, 16).replace("T", " ");
  const what = `${by} scheduled the deletion of the space ${space} on Rulark, which you administer. It takes no changes now, and everything in it will be erased after ${date} UTC.`;
  const can = "Until then you can cancel the deletion on the page of the space's members.";
  return email(to, `The space ${space} will be deleted`, [what, can], { text: "Open the space", href: link });
}

function email(to: string, subject: string, paragraphs: string[], action: { text: string; href: string }): Email {
  return {
    to,
    subject,
    text: [...paragraphs, `${action.text}: ${action.href}`].join("\n\n"),
    html: `<!DOCTYPE html>${(
      <html lang="en">
        <body style="font-family: sans-serif; font-size: 16px; line-height: 1.5">
          {paragraphs.map((p) => (
            <p>{p}</p>
          ))}
          <p>
            <a href={action.href}>{action.text}</a>
          </p>
        </body>
      </html>
    )}`,
  };
}
