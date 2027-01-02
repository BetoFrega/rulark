// What a person chooses about how the web app behaves for them (RULARK-252 to 255 and 290).
import { eq } from "drizzle-orm";
import { users } from "#shared-tables";
import type { Db } from "../db/client";

export const changeViews = ["diff", "both", "new"] as const;
export type ChangeView = (typeof changeViews)[number];

// The values of each preference. The first of each is what holds until the person chooses.
export const preferenceValues = {
  // last: each pending change opens in the way the person chose last on a Rule's page.
  changeView: ["last", ...changeViews],
  theme: ["system", "light", "dark"],
  afterApproval: ["next", "stay"],
  dateFormat: ["english", "browser"],
  citedRule: ["below", "panel"],
  // Not a choice on the preferences page: the way last chosen on a Rule's page.
  lastChangeView: changeViews,
} as const;
export type Preferences = { [Name in keyof typeof preferenceValues]?: (typeof preferenceValues)[Name][number] };

// The preferences among the fields of a form, a cookie or a row. Anything else is left out.
export function readPreferences(fields: Record<string, unknown>): Preferences {
  return Object.fromEntries(Object.entries(preferenceValues).flatMap(([name, values]) => (values.some((value) => value === fields[name]) ? [[name, fields[name]]] : [])));
}

// How a pending change opens for this person now.
export function openView({ changeView = "last", lastChangeView = "diff" }: Preferences): ChangeView {
  return changeView === "last" ? lastChangeView : changeView;
}

// On the account, so that they follow the person across devices.
export interface PreferenceStore {
  read(userId: string): Promise<Preferences>;
  save(userId: string, preferences: Preferences): Promise<void>;
}

export function preferenceStore(db: Db): PreferenceStore {
  return {
    async read(userId) {
      const [row] = await db
        .select({ changeView: users.changeView, lastChangeView: users.lastChangeView, theme: users.theme, afterApproval: users.afterApproval, dateFormat: users.dateFormat, citedRule: users.citedRule })
        .from(users)
        .where(eq(users.id, userId));
      return readPreferences(row ?? {});
    },
    async save(userId, preferences) {
      await db.update(users).set(preferences).where(eq(users.id, userId));
    },
  };
}
