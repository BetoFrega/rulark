import { and, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { hashOf, newToken } from "../core/tokens";
import type { Db } from "../db/client";
import type { Email } from "../web/invite-email";
import { emails } from "./schema";
import type { TermsVersion } from "./terms";

export const LINK_HOURS = 24;
// Anyone with a GitHub account can have Rulark write to an address they type, so a person gets few links.
export const LINKS_A_DAY = 5;
export const SECONDS_BETWEEN_LINKS = 60;
const DAY = 24 * 60 * 60 * 1000;

export async function addressOf(db: Db, githubId: string) {
  const [row] = await db.select().from(emails).where(eq(emails.githubId, githubId));
  return row;
}

export async function confirm(db: Db, githubId: string, address: string): Promise<void> {
  const settled = { confirmed: address, pending: null, tokenHash: null };
  await db.insert(emails).values({ githubId, ...settled }).onConflictDoUpdate({ target: emails.githubId, set: settled });
}

// No link went out in the last day, so the row no longer limits anything.
const spent = (now: Date) => or(isNull(emails.sentAt), lte(emails.sentAt, new Date(now.getTime() - DAY)));

// Confirms what a link was sent for, in one statement: nothing is written back for a person erased since they opened it.
export async function confirmLink(db: Db, token: string, address: string): Promise<boolean> {
  const rows = await db
    .update(emails)
    .set({ confirmed: address, pending: null, tokenHash: null })
    .where(and(eq(emails.tokenHash, await hashOf(token)), eq(emails.pending, address)))
    .returning({ githubId: emails.githubId });
  return rows.length > 0;
}

// Erases people's addresses. After a link in the last day, the count of links stays until eraseSpentCounts, so that
// erasing does not lift the limit of CLOUD-034.
export async function forgetAddresses(db: Db, githubIds: string[], now = new Date()): Promise<void> {
  await db.delete(emails).where(and(inArray(emails.githubId, githubIds), spent(now)));
  await db.update(emails).set({ confirmed: null, pending: null, tokenHash: null }).where(inArray(emails.githubId, githubIds));
}

// Removes the rows that forgetAddresses left with a count only.
export async function eraseSpentCounts(db: Db, now = new Date()): Promise<void> {
  await db.delete(emails).where(and(isNull(emails.confirmed), isNull(emails.pending), isNull(emails.tokenHash), spent(now)));
}

// The token of a new link to this address, or which limit refused it (CLOUD-034). An earlier link stops working only when
// a new one is made. One statement, so that requests made at the same moment cannot pass a limit together.
export async function newLink(db: Db, githubId: string, address: string, now = new Date()): Promise<{ token: string } | { refused: "minute" | "day" }> {
  const token = newToken();
  const link = { pending: address, tokenHash: await hashOf(token), sentAt: now };
  const sameDay = sql`${emails.sentSince} > ${new Date(now.getTime() - DAY).toISOString()}::timestamptz`;
  const rows = await db
    .insert(emails)
    .values({ githubId, ...link, sentSince: now, sentCount: 1 })
    .onConflictDoUpdate({
      target: emails.githubId,
      set: {
        ...link,
        sentSince: sql`case when ${sameDay} then ${emails.sentSince} else ${now.toISOString()}::timestamptz end`,
        sentCount: sql`case when ${sameDay} then ${emails.sentCount} + 1 else 1 end`,
      },
      setWhere: sql`(${emails.sentAt} is null or ${emails.sentAt} <= ${new Date(now.getTime() - SECONDS_BETWEEN_LINKS * 1000).toISOString()}::timestamptz) and not (coalesce(${sameDay}, false) and ${emails.sentCount} >= ${LINKS_A_DAY})`,
    })
    .returning({ githubId: emails.githubId });
  if (rows.length) return { token };
  const row = await addressOf(db, githubId);
  const usedUp = row?.sentSince && now.getTime() - row.sentSince.getTime() < DAY && row.sentCount >= LINKS_A_DAY;
  return { refused: usedUp ? "day" : "minute" };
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

export const termsEmail = (to: string, next: TermsVersion, url: string) =>
  message(
    to,
    "The Terms of Service of Rulark Cloud are changing",
    [`A new version takes effect on ${next.effectiveOn}. From that day until you agree to it, your agents can do nothing, and you can only read it, agree to it, download your data, delete your account, leave the waitlist or sign out.`, `What changes: ${next.changes}`, "If you do not agree, you can download your data and delete your account before then."],
    { label: "Read the new version", url },
  );
