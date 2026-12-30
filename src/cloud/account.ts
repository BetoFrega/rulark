// What Rulark Cloud keeps about a GitHub account: the address it writes to, the place on the waitlist and what they
// agreed to. The person takes
// it with them (RULARK-219) and it goes with their account (RULARK-218).
import { asc, eq } from "drizzle-orm";
import type { InstanceData } from "../core/account";
import { addressOf } from "./email";
import { agreements, emails, termsNotices, waitlist } from "./schema";
import { entry } from "./waitlist";

export const account: InstanceData = {
  // No token, and not who brought them, who is another person.
  async data(db, githubId) {
    const address = await addressOf(db, githubId);
    const waiting = await entry(db, githubId);
    const agreed = await db.select({ version: agreements.version, agreedAt: agreements.agreedAt }).from(agreements).where(eq(agreements.githubId, githubId)).orderBy(asc(agreements.version));
    return {
      ...(agreed.length && { termsAgreed: agreed }),
      ...(address && { email: { confirmed: address.confirmed, pending: address.pending, linkSentAt: address.sentAt } }),
      ...(waiting && {
        waitlist: { githubLogin: waiting.githubLogin, githubEmail: waiting.githubEmail, linkCode: waiting.linkCode, joinedAt: waiting.joinedAt, letInAt: waiting.letInAt },
      }),
    };
  },
  async address(db, githubId) {
    const [row] = await db.select({ confirmed: emails.confirmed }).from(emails).where(eq(emails.githubId, githubId));
    return row?.confirmed ?? undefined;
  },
  // Whoever brought them loses the point, and whoever they brought stops naming them.
  async erase(tx, githubId) {
    await tx.update(waitlist).set({ broughtBy: null, counted: false }).where(eq(waitlist.broughtBy, githubId));
    await tx.delete(waitlist).where(eq(waitlist.githubId, githubId));
    await tx.delete(emails).where(eq(emails.githubId, githubId));
    await tx.delete(agreements).where(eq(agreements.githubId, githubId));
    await tx.delete(termsNotices).where(eq(termsNotices.githubId, githubId));
  },
};
