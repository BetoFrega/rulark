import { type ChangeView, type Preferences, preferenceValues } from "../core/preferences";
import { SinglePage } from "./layout";
import { Outcome } from "./settings-layout";

export const changeViewNames: Record<ChangeView, string> = { diff: "Differences", both: "Before and after", new: "New only" };

type Choice = Exclude<keyof Preferences, "lastChangeView">;

const choices: { [Name in Choice]: { label: string; values: Record<NonNullable<Preferences[Name]>, string> } } = {
  theme: { label: "Theme", values: { system: "Same as the system", light: "Light", dark: "Dark" } },
  changeView: { label: "Pending changes open as", values: { last: "The last one I used", ...changeViewNames } },
  afterApproval: { label: "After approving a Rule", values: { next: "Open the next one that waits", stay: "Stay on the approved Rule" } },
  citedRule: { label: "A cited Rule opens", values: { below: "Below its line", panel: "In a panel" } },
  dateFormat: { label: "Dates and times", values: { english: "In English", browser: "As this browser writes them" } },
};

export function PreferencesPage({ preferences, saved }: { preferences: Preferences; saved: boolean }) {
  return (
    <SinglePage title="Preferences" preferences={preferences}>
      {saved && <Outcome notice={{ text: "Your preferences are saved." }} url="/preferences" />}
      <form class="fields" method="post" action="/preferences">
        {(Object.keys(choices) as Choice[]).map((name) => (
          <label>
            {choices[name].label}
            <select name={name} autocomplete="off">
              {preferenceValues[name].map((value) => (
                <option value={value} selected={value === preferences[name]}>
                  {(choices[name].values as Record<string, string>)[value]}
                </option>
              ))}
            </select>
          </label>
        ))}
        <button type="submit" class="button">
          Save
        </button>
      </form>
      <p>
        <a href="/">All Rules</a>
      </p>
    </SinglePage>
  );
}
