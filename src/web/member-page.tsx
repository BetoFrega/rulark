import { INVITE_DAYS } from "../core/invites";
import type { GivenRole } from "../core/members";
import { type Product, productLabel } from "../core/products";
import { type Role, roleNames, roles } from "../core/roles";
import type { MemberList, SeenInvite, SeenMember } from "../core/spaces";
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
  // The prefix of the product whose roles these are; left out for the roles on the space.
  product?: string;
  included?: boolean;
  ticked: Role[];
  email?: string;
  access?: "whole" | "products";
  products?: string[];
  text: string;
}

// The outcome of what the person just did. link: the one of a new invite, which is on this page only, because the database keeps no way back to it.
export interface MembersNotice {
  text: string;
  link?: string;
  refused?: true;
}

// Every form sends back the id of the space, so that it changes the space this page names.
export interface MembersPageProps extends MemberList {
  // The user id of the person who reads the page, or null when nobody signs in to this Rulark.
  you: string | null;
  // Whether this Rulark can send the link itself.
  canEmail: boolean;
  notice?: MembersNotice;
  refused?: RefusedMembersForm;
  // The name Rulark refused, and why.
  renameRefused?: { typed: string; text: string };
}

export function MembersPage({ id, space, members, invites, administered, you, administers, canEmail, notice, refused, renameRefused }: MembersPageProps) {
  const seenProducts = [...administered, ...members.flatMap((m) => m.products.map((p) => p.product))];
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
      <p>Every member reads the Rules of the products they see and asks questions. For anything else, a role is needed.</p>
      {members.length === 0 && <p>Nobody signs in to this Rulark, so it has no members.</p>}
      <ul class="products">
        {members.map((member) => (
          <li>
            <h2>
              {member.login}
              {member.userId === you && " (you)"}
            </h2>
            {member.whole ? <Roles roles={member.roles} /> : <p class="soft">Only in some products</p>}
            {member.products.map(({ product, roles }) => (
              <>
                <h3>On {productLabel(product, seenProducts)}</h3>
                <Roles roles={roles} />
              </>
            ))}
            {administers && member.whole && <RolesForm spaceId={id} member={member} refused={refused?.member === member.userId && refused.product === undefined ? refused : undefined} />}
            {administered.length > 0 && <ProductRolesForms spaceId={id} member={member} administered={administered} refused={refused?.member === member.userId && refused.product !== undefined ? refused : undefined} />}
            {administers && you !== null && member.userId !== you && <RemoveForm spaceId={id} member={member} />}
            {member.userId === you && <LeaveForm spaceId={id} space={space} />}
          </li>
        ))}
      </ul>
      {!administers && administered.length === 0 && <p class="soft">Only a person with the Administers role changes roles and invites people.</p>}
      {(administers || administered.length > 0) && you !== null && <Invites spaceId={id} invites={invites} administers={administers} administered={administered} canEmail={canEmail} refused={refused?.member === null ? refused : undefined} />}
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

function Roles({ roles: own }: { roles: GivenRole[] }) {
  if (own.length === 0) return <p class="soft">No role</p>;
  return (
    <ul class="roles">
      {roles.flatMap((role) => own.filter((r) => r.role === role)).map(({ role, givenBy, givenAt }) => (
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
  );
}

function Invites({ spaceId, invites, administers, administered, canEmail, refused }: { spaceId: number; invites: SeenInvite[]; administers: boolean; administered: Product[]; canEmail: boolean; refused: RefusedMembersForm | undefined }) {
  return (
    <>
      <h2>Invites</h2>
      <details open={refused !== undefined}>
        <summary class="button">Invite a person</summary>
        <form class="fields" method="post" action="/invites" autocomplete="off">
          <HiddenFields fields={{ space: String(spaceId) }} />
          {refused && <Refusal text={refused.text} />}
          <AccessChoice administers={administers} administered={administered} refused={refused} />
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
                {invite.roles.length === 0 ? "No role" : invite.roles.map((r) => roleNames[r]).join(", ")}
                {invite.products && `, only on ${invite.products.map((p) => productLabel(p, administered)).join(", ")}`}. Made by {invite.invitedBy} on <Time at={invite.madeAt} />, open for {INVITE_DAYS} days.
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

// Whoever administers only some products can give access to nothing else.
function AccessChoice({ administers, administered, refused }: { administers: boolean; administered: Product[]; refused: RefusedMembersForm | undefined }) {
  if (administered.length === 0) return <HiddenFields fields={{ access: "whole" }} />;
  return (
    <fieldset class="ticks">
      <legend>What the person sees</legend>
      {administers && (
        <>
          <label>
            <input type="radio" name="access" value="whole" checked={(refused?.access ?? "whole") === "whole"} />
            <span>
              The whole space <span class="soft">All its products, except the restricted ones</span>
            </span>
          </label>
          <label>
            <input type="radio" name="access" value="products" checked={refused?.access === "products"} />
            <span>Only the products ticked here:</span>
          </label>
        </>
      )}
      {administered.map((product) => (
        <label class={administers ? "under" : undefined}>
          <input type="checkbox" name="product" value={product.prefix} checked={refused?.products?.includes(product.prefix)} />
          <span>{productLabel(product, administered)}</span>
        </label>
      ))}
    </fieldset>
  );
}

function RemoveForm({ spaceId, member }: { spaceId: number; member: SeenMember }) {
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

// One form for each product that the person who reads the page administers.
function ProductRolesForms({ spaceId, member, administered, refused }: { spaceId: number; member: SeenMember; administered: Product[]; refused: RefusedMembersForm | undefined }) {
  return (
    <details open={refused !== undefined}>
      <summary class="button small" aria-label={`Change roles on a product: ${member.login}`}>
        Change roles on a product
      </summary>
      {administered.map((product) => {
        const label = productLabel(product, administered);
        const own = member.products.find((p) => p.product.prefix === product.prefix)?.roles.map((r) => r.role);
        const typed = refused?.product === product.prefix ? refused : undefined;
        return (
          <form class="fields" method="post" action={`/members/${member.userId}/products/${product.prefix}`} autocomplete="off">
            <HiddenFields fields={{ space: String(spaceId) }} />
            <h3>{label}</h3>
            {typed && <Refusal text={typed.text} />}
            {own && <HiddenFields fields={{ was: "included" }} />}
            {own?.map((role) => (
              <input type="hidden" name="shown" value={role} />
            ))}
            <label class="tick">
              <input type="checkbox" name="included" value="yes" checked={typed ? typed.included : own !== undefined} />
              <span>
                Included{" "}
                <span class="soft">{member.whole ? `Sees ${label} also while it is restricted` : `Sees ${label}`}. Any role below includes the person too</span>
              </span>
            </label>
            <RoleTicks legend={`Roles of ${member.login} on ${label}`} ticked={typed?.ticked ?? own ?? []} />
            {/* Said to every administrator in the same words, so it tells nothing about products they do not see (RULARK-114). */}
            {own && !member.whole && <p class="soft">With Included and every role unticked, {member.login} also leaves the space if {label} is the only product they are in.</p>}
            <div class="send">
              <button type="submit" class="button main" aria-label={`Save roles of ${member.login} on ${label}`}>
                Save
              </button>
            </div>
          </form>
        );
      })}
    </details>
  );
}

function RolesForm({ spaceId, member, refused }: { spaceId: number; member: SeenMember; refused: RefusedMembersForm | undefined }) {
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
