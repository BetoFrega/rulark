import { type DeletionLink, FROZEN_DAYS } from "../core/deletion";
import { HiddenFields, SinglePage, Time } from "./layout";
import { settingsPath } from "./settings-layout";

// What a confirmation link opens. Opening it changes nothing: the button does.
export function ConfirmDeletionPage({ link: { name, kind }, token }: { link: DeletionLink; token: string }) {
  return (
    <SinglePage title={kind === "now" ? "Delete now" : "Delete the space"} heading={kind === "now" ? `Delete ${name} now?` : `Delete ${name}?`}>
      <p>
        {kind === "now"
          ? "Everything in the space is erased right away, and nobody can bring it back."
          : `The space takes no changes for ${FROZEN_DAYS} days, and then everything in it is erased. Until then, anyone who administers it can cancel.`}
      </p>
      <form method="post" action="/delete-space" data-once>
        <HiddenFields fields={{ token }} />
        <button type="submit" class="button main">
          {kind === "now" ? `Erase ${name} now` : `Schedule the deletion of ${name}`}
        </button>
      </form>
      <p>
        <a href="/">All Rules</a>
      </p>
    </SinglePage>
  );
}

// On every page that shows the content of a space whose deletion is scheduled.
export function FrozenNotice({ space, deletesAt }: { space: number; deletesAt: Date }) {
  return (
    <aside class="message refused" aria-label="Deletion of this space">
      <p>
        This space is being deleted: it takes no changes, and everything in it is erased after <Time at={deletesAt} />.{" "}
        <a href={settingsPath.space(space)}>See who can cancel</a>
      </p>
    </aside>
  );
}
