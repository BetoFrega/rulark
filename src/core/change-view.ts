import { eq } from "drizzle-orm";
import { users } from "../db/auth-schema";
import type { Db } from "../db/client";

// The ways to read a pending change to an approved version.
export const changeViews = ["diff", "both", "new"] as const;
export type ChangeView = (typeof changeViews)[number];
// last: each pending change opens in the way the person chose last on a Rule's page.
export const changePreferences = ["last", ...changeViews] as const;
export type ChangePreference = (typeof changePreferences)[number];

export interface ChangeViewChoice {
  preference: ChangePreference;
  // How a pending change opens for this person now.
  open: ChangeView;
}

// What one person chose, on their account, so that it follows them across devices.
export interface ChangeViewStore {
  read(userId: string): Promise<ChangeViewChoice>;
  prefer(userId: string, preference: ChangePreference): Promise<void>;
  used(userId: string, view: ChangeView): Promise<void>;
}

export function changeViewStore(db: Db): ChangeViewStore {
  const save = async (userId: string, values: Partial<typeof users.$inferInsert>) => {
    await db.update(users).set(values).where(eq(users.id, userId));
  };
  return {
    async read(userId) {
      const [row] = await db.select({ preference: users.changeView, last: users.lastChangeView }).from(users).where(eq(users.id, userId));
      const preference = row?.preference ?? "last";
      return { preference, open: preference === "last" ? (row?.last ?? "diff") : preference };
    },
    prefer: (userId, preference) => save(userId, { changeView: preference }),
    used: (userId, view) => save(userId, { lastChangeView: view }),
  };
}
