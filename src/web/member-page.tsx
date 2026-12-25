import type { SpaceMember } from "../core/members";
import { type Role, roleNames, roles } from "../core/roles";
import { Icon, SinglePage, Time } from "./layout";

const roleUses: Record<Role, string> = {
  writes: "Creates and changes Rules, and answers questions",
  approves: "Approves versions, sets the priority of Rules, and sets Rules aside",
  builds: "Takes Deltas and records their pull requests",
  administers: "Gives roles, and registers products and repositories",
};

// The form Rulark refused, with the roles the person ticked.
export interface RefusedRoles {
  member: string;
  ticked: Role[];
  text: string;
}

// you: the user id of the person who reads the page. administers: whether they can change roles.
// saved: the login of the member whose roles were just saved.
export function MembersPage({ members, you, administers, saved, refused }: { members: SpaceMember[]; you: string | null; administers: boolean; saved?: string; refused?: RefusedRoles }) {
  return (
    <SinglePage title="Members">
      {saved && (
        <div class="message" role="status" tabindex={-1} autofocus data-url="/members">
          <Icon name="done" />
          <p>The roles of {saved} are saved.</p>
        </div>
      )}
      {refused && !members.some((m) => m.userId === refused.member) && (
        <div class="message refused" role="status" tabindex={-1} autofocus data-url="/members">
          <Icon name="refused" />
          <p>{refused.text}</p>
        </div>
      )}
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
            {administers && <RolesForm member={member} refused={refused?.member === member.userId ? refused : undefined} />}
          </li>
        ))}
      </ul>
      {!administers && <p class="soft">Only a person with the Administers role changes roles.</p>}
      <p>
        <a href="/">All Rules</a>
      </p>
    </SinglePage>
  );
}

function RolesForm({ member, refused }: { member: SpaceMember; refused: RefusedRoles | undefined }) {
  const own = member.roles.map((r) => r.role);
  return (
    <details open={refused !== undefined}>
      <summary class="button small" aria-label={`Change roles of ${member.login}`}>
        Change roles
      </summary>
      <form class="fields" method="post" action={`/members/${member.userId}/roles`} autocomplete="off">
        {refused && (
          <p class="error" role="status" tabindex={-1} autofocus>
            <Icon name="refused" /> {refused.text}
          </p>
        )}
        {own.map((role) => (
          <input type="hidden" name="shown" value={role} />
        ))}
        <fieldset class="ticks">
          <legend class="hidden-text">Roles of {member.login}</legend>
          {roles.map((role) => (
            <label>
              <input type="checkbox" name="role" value={role} checked={(refused?.ticked ?? own).includes(role)} />
              <span>
                {roleNames[role]} <span class="soft">{roleUses[role]}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <div class="send">
          <button type="submit" class="button main" aria-label={`Save roles of ${member.login}`}>
            Save
          </button>
        </div>
      </form>
    </details>
  );
}
