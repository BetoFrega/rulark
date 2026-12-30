import { and, eq, isNull, max, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { describeEmailError, type Log } from "../log";
import type { SendEmail } from "../web/invite-email";
import { termsEmail } from "./email";
import { agreements, emails, termsNotices } from "./schema";
import { daysBetween, NOTICE_DAYS, type TermsVersion, today } from "./terms";

export const NOTICES_A_RUN = 200;

export async function agree(db: Db, githubId: string, version: number): Promise<void> {
  await db.insert(agreements).values({ githubId, version }).onConflictDoNothing();
}

// The newest version this person agreed to.
export async function agreedTo(db: Db, githubId: string): Promise<number | undefined> {
  const [row] = await db.select({ version: max(agreements.version) }).from(agreements).where(eq(agreements.githubId, githubId));
  return row?.version ?? undefined;
}

// Emails everyone who agreed to an earlier version about one that is published and not yet in effect (CLOUD-040).
export async function sendTermsNotices({ db, versions, sendEmail, log, baseUrl, day = today() }: { db: Db; versions: TermsVersion[]; sendEmail: SendEmail; log: Log; baseUrl: string; day?: string }): Promise<void> {
  for (const next of versions.slice(1)) {
    if (!next.needsAgreement || next.publishedOn > day || next.effectiveOn <= day) continue;
    const due = await db
      .select({ githubId: emails.githubId, address: emails.confirmed })
      .from(agreements)
      .innerJoin(emails, eq(emails.githubId, agreements.githubId))
      .leftJoin(termsNotices, and(eq(termsNotices.githubId, agreements.githubId), eq(termsNotices.version, next.version)))
      .where(isNull(termsNotices.githubId))
      .groupBy(emails.githubId, emails.confirmed)
      .having(sql`max(${agreements.version}) < ${next.version}`)
      // A Worker's run has a limit of requests, so the rest go in the next hour.
      .limit(NOTICES_A_RUN);
    if (due.length && daysBetween(day, next.effectiveOn) < NOTICE_DAYS) log("terms.notice_late", { version: next.version, effectiveOn: next.effectiveOn });
    for (const { githubId, address } of due) {
      if (!address) continue;
      // Marked first, so that two runs at once send one email.
      const marked = await db.insert(termsNotices).values({ githubId, version: next.version }).onConflictDoNothing().returning({ githubId: termsNotices.githubId });
      if (!marked.length) continue;
      try {
        await sendEmail(termsEmail(address, next, `${baseUrl}/terms?version=${next.version}`));
      } catch (error) {
        log("email.send_failed", { kind: "terms", githubId, error: describeEmailError(error) });
        await db.delete(termsNotices).where(and(eq(termsNotices.githubId, githubId), eq(termsNotices.version, next.version)));
      }
    }
  }
}
