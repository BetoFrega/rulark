import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { account } from "../src/cloud/account";
import { emails } from "../src/cloud/schema";
import { eraseExpiredRecords } from "../src/core/expired-records";
import type { SpaceDb } from "../src/core/texts";
import { sessions, spaceInvites, users, verifications } from "../src/db/schema";
import { withTestDb } from "./db";

// A block of its own: in the Workers runtime every test file shares one top level, and so its hooks.
describe("expired records", () => {
  let db: SpaceDb;
  let close: () => Promise<void>;
  beforeEach(async () => {
    ({ db, close } = await withTestDb());
  });
  afterEach(() => close());

  const now = new Date("2026-03-10T12:00:00Z");
  const ago = (hours: number) => new Date(now.getTime() - hours * 60 * 60 * 1000);

  it("erases expired sessions, confirmations and invite addresses, and keeps the ones still valid (RULARK-222)", async () => {
    await db.insert(users).values({ id: "Ana", name: "Ana", email: "ana@example.com" });
    await db.insert(sessions).values(
      [["old", ago(1)], ["live", ago(-1)]].map(([id, expiresAt]) => ({ id: id as string, token: id as string, userId: "Ana", expiresAt: expiresAt as Date, ipAddress: "203.0.113.7", userAgent: "Firefox" })),
    );
    await db.insert(verifications).values([
      { id: "old", identifier: "a", value: "v", expiresAt: ago(1) },
      { id: "live", identifier: "b", value: "v", expiresAt: ago(-1) },
    ]);
    const invite = { spaceId: 1, roles: [], invitedBy: "Ana" };
    await db.insert(spaceInvites).values([
      { ...invite, tokenHash: "old", email: "old@example.com", madeAt: ago(8 * 24) },
      { ...invite, tokenHash: "live", email: "live@example.com", madeAt: ago(6 * 24) },
    ]);
    await db.insert(emails).values([
      { githubId: "1", pending: "old@example.com", tokenHash: "old", sentAt: ago(25), sentCount: 2 },
      { githubId: "2", confirmed: "kept@example.com", pending: "live@example.com", tokenHash: "live", sentAt: ago(23) },
    ]);

    await eraseExpiredRecords(db, account, now);

    expect((await db.select().from(sessions)).map((row) => row.id)).toEqual(["live"]);
    expect((await db.select().from(verifications)).map((row) => row.id)).toEqual(["live"]);
    const invites = await db.select().from(spaceInvites).orderBy(spaceInvites.madeAt);
    expect(invites.map((row) => row.email)).toEqual([null, "live@example.com"]);
    const links = await db.select().from(emails).orderBy(emails.githubId);
    expect(links.map((row) => [row.confirmed, row.pending, row.tokenHash, row.sentCount])).toEqual([
      [null, null, null, 2],
      ["kept@example.com", "live@example.com", "live", 0],
    ]);
  });
});
