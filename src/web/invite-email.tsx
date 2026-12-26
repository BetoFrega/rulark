import { INVITE_DAYS } from "../core/invites";
import type { Role } from "../core/roles";

export interface Email {
  to: string;
  subject: string;
  text: string;
  html: string;
}

// Sends one email, or throws. The entry provides it; without it, Rulark offers only the link to copy.
export type SendEmail = (email: Email) => Promise<void>;

// What each role lets a person do, after "you will be able to".
const abilities: Record<Role, string> = {
  writes: "write and change Rules",
  approves: "approve Rules",
  builds: "take changes to build",
  administers: "invite people, give roles, and manage products and repositories",
};

export function abilitiesOf(roles: readonly Role[]): string[] {
  return ["read the Rules and ask questions", ...roles.map((r) => abilities[r])];
}

// Anyone can have Rulark send this to a stranger, so the login and the name of the space are the only text a user chose (RULARK-048).
export function inviteEmail({ to, invitedBy, space, roles, link }: { to: string; invitedBy: string; space: string; roles: readonly Role[]; link: string }): Email {
  const invited = `${invitedBy} invited you to the space ${space} on Rulark.`;
  const what = "Rulark keeps a product's Rules: what the product must do, who approved it, and whether it is built and tested.";
  const can = "In this space you will be able to:";
  const until = `The link works once, for ${INVITE_DAYS} days, and you sign in with GitHub. If you do not know who invited you, ignore this email.`;
  const own = abilitiesOf(roles);
  return {
    to,
    subject: `${invitedBy} invited you to the space ${space} on Rulark`,
    text: [invited, what, [can, ...own.map((a) => `- ${a}`)].join("\n"), `Join the space: ${link}`, until].join("\n\n"),
    html: `<!DOCTYPE html>${(
      <html lang="en">
        <body style="font-family: sans-serif; font-size: 16px; line-height: 1.5">
          <p>{invited}</p>
          <p>{what}</p>
          <p>{can}</p>
          <ul>
            {own.map((a) => (
              <li>{a}</li>
            ))}
          </ul>
          <p>
            <a href={link}>Join the space</a>
          </p>
          <p>{until}</p>
        </body>
      </html>
    )}`,
  };
}
