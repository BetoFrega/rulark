import { eq } from "drizzle-orm";
import type { Db } from "../db/client";
import type { Email } from "../web/invite-email";
import { emails } from "./schema";

export const LINK_HOURS = 24;
// Anyone with a GitHub account can have Rulark write to an address they type, so a person gets few links.
const SECONDS_BETWEEN_LINKS = 60;
export const LINKS_A_DAY = 5;
const DAY = 24 * 60 * 60 * 1000;

export async function addressOf(db: Db, githubId: string) {
  const [row] = await db.select().from(emails).where(eq(emails.githubId, githubId));
  return row;
}

export async function confirm(db: Db, githubId: string, address: string): Promise<void> {
  const settled = { confirmed: address, pending: null, tokenHash: null };
  await db.insert(emails).values({ githubId, ...settled }).onConflictDoUpdate({ target: emails.githubId, set: settled });
}

async function hashOf(token: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// The token of a new link to this address, or undefined when this person had too many. An earlier link stops working.
export async function newLink(db: Db, githubId: string, address: string, now = new Date()): Promise<string | undefined> {
  const before = await addressOf(db, githubId);
  const sameDay = before?.sentSince && now.getTime() - before.sentSince.getTime() < DAY;
  if (before?.sentAt && now.getTime() - before.sentAt.getTime() < SECONDS_BETWEEN_LINKS * 1000) return undefined;
  if (sameDay && before.sentCount >= LINKS_A_DAY) return undefined;
  const token = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, "0")).join("");
  const sent = {
    pending: address,
    tokenHash: await hashOf(token),
    sentAt: now,
    sentSince: sameDay ? before.sentSince : now,
    sentCount: sameDay ? before.sentCount + 1 : 1,
  };
  await db.insert(emails).values({ githubId, ...sent }).onConflictDoUpdate({ target: emails.githubId, set: sent });
  return token;
}

// The address this token confirms, while it is the latest link and not older than LINK_HOURS.
export async function addressToConfirm(db: Db, token: string, now = new Date()) {
  const [row] = await db.select().from(emails).where(eq(emails.tokenHash, await hashOf(token)));
  if (!row?.pending || !row.sentAt || now.getTime() - row.sentAt.getTime() > LINK_HOURS * 60 * 60 * 1000) return undefined;
  return { githubId: row.githubId, address: row.pending };
}

function message(to: string, subject: string, lines: string[], link: { label: string; url: string }): Email {
  return {
    to,
    subject,
    text: [...lines, `${link.label}: ${link.url}`].join("\n\n"),
    html: `<!DOCTYPE html>${String(
      <html lang="en">
        <body style="font-family: sans-serif; font-size: 16px; line-height: 1.5">
          {lines.map((line) => (
            <p>{line}</p>
          ))}
          <p>
            <a href={link.url}>{link.label}</a>
          </p>
        </body>
      </html>,
    )}`,
  };
}

export const confirmationEmail = (to: string, url: string) =>
  message(
    to,
    "Confirm your email address for Rulark Cloud",
    ["Someone asked Rulark Cloud to use this address.", `The link works for ${LINK_HOURS} hours. If it was not you, ignore this email.`],
    { label: "Confirm this address", url },
  );

export const letInEmail = (to: string, url: string) =>
  message(to, "You can now sign in to Rulark Cloud", ["You waited on the Rulark Cloud waitlist, and now you are in.", "Sign in with the same GitHub account."], { label: "Sign in", url });
