// What Rulark Cloud keeps about a GitHub account: the address it writes to and the place on the waitlist. The person takes
// it with them (RULARK-219) and it goes with their account (RULARK-218).
import { and, eq, isNotNull, lte } from "drizzle-orm";
import type { InstanceData } from "../core/account";
import { addressOf, LINK_HOURS } from "./email";
import { emails, waitlist } from "#cloud-tables";
import { entry, isLetIn } from "./waitlist";

export const account: InstanceData = {
  admits: isLetIn,
  // No token, and not who brought them, who is another person.
  async data(db, githubId) {
    const address = await addressOf(db, githubId);
    const waiting = await entry(db, githubId);
    return {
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
  erase: (q, githubId, when) => [
    q.update(waitlist).set({ broughtBy: null, counted: false }).where(and(eq(waitlist.broughtBy, githubId), when)),
    q.delete(waitlist).where(and(eq(waitlist.githubId, githubId), when)),
    q.delete(emails).where(and(eq(emails.githubId, githubId), when)),
  ],
  // A link nobody opened in time: its address goes, and the counts that limit new links stay.
  async expire(db, now) {
    await db.update(emails).set({ pending: null, tokenHash: null }).where(and(isNotNull(emails.pending), lte(emails.sentAt, new Date(now.getTime() - LINK_HOURS * 60 * 60 * 1000))));
  },
};
