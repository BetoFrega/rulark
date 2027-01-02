// The daily email to who can approve Rules (RULARK-332, 333). Each space says what waits in it.
import { eq, isNull, or, and } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import { addressOf, type InstanceData } from "./core/account";
import type { Db } from "./db/client";
import * as shared from "./db/shared-sqlite-schema";
import { describeEmailError, describeError, logToStderr } from "./log";
import type { SpaceEnv, Waiting } from "./space-object";
import { approvalEmail } from "./web/approval-email";
import type { SendEmail } from "./web/invite-email";

const { spaceMembers: directory, spaces, users } = shared;

export async function emailApprovers(env: SpaceEnv, { send, baseUrl, instance }: { send: SendEmail; baseUrl: string; instance?: InstanceData }): Promise<void> {
  const db = drizzle(env.DB);
  const members = await db
    .select({ userId: users.id, email: users.email, githubId: users.githubId, space: spaces.id, name: spaces.name, textKey: spaces.textKey })
    .from(directory)
    .innerJoin(users, eq(users.id, directory.userId))
    .innerJoin(spaces, eq(spaces.id, directory.spaceId))
    // A blocked person or space is not reached, and a space whose deletion is scheduled takes no approval.
    .where(and(isNull(users.blockedAt), or(isNull(users.dailyEmail), eq(users.dailyEmail, "on")), isNull(spaces.blockedAt), isNull(spaces.deletesAt)));

  const waiting = new Map<string, (Waiting & { space: string })[]>();
  for (const [space, inSpace] of Map.groupBy(members, (m) => m.space)) {
    const { name, textKey } = inSpace[0]!;
    try {
      const found = await env.SPACE.getByName(String(space), { locationHint: "enam" }).waitingFor(textKey, inSpace.map((m) => m.userId));
      for (const version of found) waiting.set(version.userId, [...(waiting.get(version.userId) ?? []), { ...version, space: name }]);
    } catch (error) {
      logToStderr("approval_email.space_failed", { space, error: describeError(error) });
    }
  }

  const people = new Map(members.map((m) => [m.userId, m]));
  for (const [userId, versions] of waiting) {
    try {
      const to = await addressOf(db as unknown as Db, people.get(userId)!, instance);
      await send(approvalEmail({ to, baseUrl, versions, now: new Date() }));
    } catch (error) {
      logToStderr("approval_email.failed", { userId, error: describeEmailError(error) });
    }
  }
}
