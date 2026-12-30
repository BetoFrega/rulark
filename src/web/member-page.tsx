import { INVITE_DAYS, type OpenInvite } from "../core/invites";
import type { SpaceMember } from "../core/members";
import { type Role, roleNames, roles } from "../core/roles";
import { HiddenFields, Icon, SinglePage, Time } from "./layout";
import { TextInput } from "./product-pages";

const roleUses: Record<Role, string> = {
  writes: "Creates and changes Rules, and answers questions",
  approves: "Approves versions, sets the priority of Rules, and sets Rules aside",
  builds: "Takes Deltas and records their pull requests",
  administers: "Invites people, gives roles, and registers products and repositories",
};

// The form Rulark refused, with the roles the person ticked. member: whose roles, or null for the form that invites.
export interface RefusedMembersForm {
  member: string | null;
  ticked: Role[];
  email?: string;
  text: string;
}

// The outcome of what the person just did. link: the one of a new invite, which is on this page only, because the database keeps no way back to it.
export interface MembersNotice {
  text: string;
  link?: string;
  refused?: true;
}

export interface MembersPageProps {
  // Sent back by every form, so that it changes the space this page names.
  id: number;
  space: string;
  members: SpaceMember[];
  invites: OpenInvite[];
  // The user id of the person who reads the page, or null when nobody signs in to this Rulark.
  you: string | null;
  administers: boolean;
  // Whether this Rulark can send the link itself.
  canEmail: boolean;
  notice?: MembersNotice;
  refused?: RefusedMembersForm;
  // The name Rulark refused, and why.
  renameRefused?: { typed: string; text: string };
}

export function MembersPage({ id, space, members, invites, you, administers, canEmail, notice, refused, renameRefused }: MembersPageProps) {
  return (
    <SinglePage title="Members" heading={`Members of ${space}`}>
      {notice && (
        <div class={notice.refused ? "message refused" : "message"} role="status" tabindex={-1} autofocus data-url={`/members?space=${id}`}>
          <Icon name={notice.refused ? "refused" : "done"} />
          <p>{notice.text}</p>
        </div>
      )}
      {notice?.link && (
        <div class="fields">
          <label>
            Invite link
            <input type="text" readonly value={notice.link} />
          </label>
          <p class="soft">Copy it now: Rulark does not show it again. Whoever opens it can join, once, in the next {INVITE_DAYS} days.</p>
        </div>
      )}
      {administers && you !== null && <RenameForm spaceId={id} space={space} refused={renameRefused} />}
      <p>Every member reads all the Rules and asks questions. For anything else, a role is needed.</p>
      {members.length === 0 && <p>Nobody signs in to this Rulark, so it has no members.</p>}
      <ul class="products">
        {members.map((member) => (
          <li>
            <h2>
              {member.login}
              {member.userId === you && " (you)"}
            </h2>
            {member.roles.length === 0 ? (
              <p class="soft">No role</p>
            ) : (
              <ul class="roles">
                {roles.flatMap((role) => member.roles.filter((r) => r.role === role)).map(({ role, givenBy, givenAt }) => (
                  <li>
                    {roleNames[role]}{" "}
                    <span class="soft">
                      {givenBy ? (
                        <>
                          given by {givenBy} on <Time at={givenAt} />
                        </>
                      ) : (
                        "since before Rulark had roles"
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {administers && <RolesForm spaceId={id} member={member} refused={refused?.member === member.userId ? refused : undefined} />}
            {administers && you !== null && member.userId !== you && <RemoveForm spaceId={id} member={member} />}
            {member.userId === you && <LeaveForm spaceId={id} space={space} />}
          </li>
        ))}
      </ul>
      {!administers && <p class="soft">Only a person with the Administers role changes roles and invites people.</p>}
      {administers && you !== null && <Invites spaceId={id} invites={invites} canEmail={canEmail} refused={refused?.member === null ? refused : undefined} />}
      <p>
        <a href="/">All Rules</a>
      </p>
    </SinglePage>
  );
}

function RenameForm({ spaceId, space, refused }: { spaceId: number; space: string; refused: MembersPageProps["renameRefused"] }) {
  return (
    <details open={refused !== undefined}>
      <summary class="button small">Rename the space</summary>
      <form class="fields" method="post" action={`/spaces/${spaceId}/name`} autocomplete="off">
        <TextInput id="space-name" name="name" label="Name of the space" value={refused?.typed ?? space} error={refused?.text} />
        <div class="send">
          <button type="submit" class="button main">
            Save the name
          </button>
        </div>
      </form>
    </details>
  );
}

function Invites({ spaceId, invites, canEmail, refused }: { spaceId: number; invites: OpenInvite[]; canEmail: boolean; refused: RefusedMembersForm | undefined }) {
  return (
    <>
      <h2>Invites</h2>
      <details open={refused !== undefined}>
        <summary class="button">Invite a person</summary>
        <form class="fields" method="post" action="/invites" autocomplete="off">
          <HiddenFields fields={{ space: String(spaceId) }} />
          {refused && <Refusal text={refused.text} />}
          <RoleTicks legend="Roles of the person you invite" ticked={refused?.ticked ?? []} />
          {canEmail && (
            <label>
              Email, if Rulark should send the link
              <input type="email" name="email" value={refused?.email} />
            </label>
          )}
          <p class="soft">The person joins with a GitHub account, which has to be on this Rulark's allowlist.</p>
          <div class="send">
            <button type="submit" class="button main">
              Make the invite
            </button>
          </div>
        </form>
      </details>
      {invites.length === 0 ? (
        <p class="soft">No open invites</p>
      ) : (
        <ul class="products">
          {invites.map((invite) => (
            <li>
              <h3>{invite.email ?? "Link without an email"}</h3>
              <p class="soft">
                {invite.roles.length === 0 ? "No role" : invite.roles.map((r) => roleNames[r]).join(", ")}. Made by {invite.invitedBy} on <Time at={invite.madeAt} />, open for {INVITE_DAYS} days.
              </p>
              <form method="post" action={`/invites/${invite.id}/cancel`}>
                <HiddenFields fields={{ space: String(spaceId) }} />
                <button type="submit" class="button small" aria-label={`Cancel the invite ${invite.email ? `to ${invite.email}` : `made on ${invite.madeAt.toISOString().slice(0, 16).replace("T", " ")} UTC`}`}>
                  Cancel
                </button>
              </form>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function RemoveForm({ spaceId, member }: { spaceId: number; member: SpaceMember }) {
  return (
    <details>
      <summary class="button small" aria-label={`Remove ${member.login}`}>
        Remove
      </summary>
      <form method="post" action={`/members/${member.userId}/remove`}>
        <HiddenFields fields={{ space: String(spaceId) }} />
        <p>
          {member.login} and their agents stop seeing this space at once, and the open invites they made are cancelled. What they wrote and approved stays, with their name.
        </p>
        <button type="submit" class="button main">
          Remove {member.login}
        </button>
      </form>
    </details>
  );
}

function LeaveForm({ spaceId, space }: { spaceId: number; space: string }) {
  return (
    <details>
      <summary class="button small">Leave the space</summary>
      <form method="post" action="/members/leave">
        <HiddenFields fields={{ space: String(spaceId) }} />
        <p>You and your agents stop seeing {space} at once. The open invites you made are cancelled, and to come back you need a new one.</p>
        <button type="submit" class="button main">
          Leave {space}
        </button>
      </form>
    </details>
  );
}

function Refusal({ text }: { text: string }) {
  return (
    <p class="error" role="status" tabindex={-1} autofocus>
      <Icon name="refused" /> {text}
    </p>
  );
}

function RoleTicks({ legend, ticked }: { legend: string; ticked: Role[] }) {
  return (
    <fieldset class="ticks">
      <legend class="hidden-text">{legend}</legend>
      {roles.map((role) => (
        <label>
          <input type="checkbox" name="role" value={role} checked={ticked.includes(role)} />
          <span>
            {roleNames[role]} <span class="soft">{roleUses[role]}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function RolesForm({ spaceId, member, refused }: { spaceId: number; member: SpaceMember; refused: RefusedMembersForm | undefined }) {
  const own = member.roles.map((r) => r.role);
  return (
    <details open={refused !== undefined}>
      <summary class="button small" aria-label={`Change roles of ${member.login}`}>
        Change roles
      </summary>
      <form class="fields" method="post" action={`/members/${member.userId}/roles`} autocomplete="off">
        <HiddenFields fields={{ space: String(spaceId) }} />
        {refused && <Refusal text={refused.text} />}
        {own.map((role) => (
          <input type="hidden" name="shown" value={role} />
        ))}
        <RoleTicks legend={`Roles of ${member.login}`} ticked={refused?.ticked ?? own} />
        <div class="send">
          <button type="submit" class="button main" aria-label={`Save roles of ${member.login}`}>
            Save
          </button>
        </div>
      </form>
    </details>
  );
}
