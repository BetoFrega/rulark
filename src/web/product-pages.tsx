import { type WithdrawalLimit, withdrawalLimits } from "../db/space-schema";
import type { Child } from "hono/jsx";
import { type CheckChoices, type Product, productLabel, type ProductWithRepository } from "../core/products";
import { FROZEN_DAYS } from "../core/deletion";
import { memberSees } from "../core/access";
import { type Role, roleNames, roles } from "../core/roles";
import type { MemberList, SeenMember } from "../core/spaces";
import { HiddenFields, Icon, Time } from "./layout";
import { Refusal, type RefusedMembersForm, RoleTicks } from "./member-page";
import { noFilter, withQuery } from "./rule-index";
import { Outcome, SettingsLayout, type SettingsNotice, settingsPath, type SettingsViewer } from "./settings-layout";

// The form Rulark refused, with what the person typed, so they can correct it.
export interface RefusedProduct {
  typed: Product;
  restricted: boolean;
  field: keyof Product;
  text: string;
}

// The same for the form that connects a repository to a product.
export interface RefusedRepository {
  typed: string;
  text: string;
}

export interface ProductPageProps {
  viewer: SettingsViewer;
  list: MemberList;
  product: ProductWithRepository & CheckChoices & { rules: number };
  // Whether the person can change this product.
  administers: boolean;
  // What the page says about the check of pull requests; undefined on a Rulark that checks none. sharing: the other products
  // the person sees that have the same repository.
  checks: { sharing: string[] } | undefined;
  // The address of this Rulark, as the person reached it.
  origin: string;
  // The user id of the person who reads the page, or null when nobody signs in to this Rulark.
  you: string | null;
  notice?: SettingsNotice;
  refused?: RefusedProduct;
  refusedRepository?: RefusedRepository;
  refusedPeople?: RefusedMembersForm;
}

export function ProductPage(props: ProductPageProps) {
  const { viewer, list, product, administers, checks, origin, notice, refused, refusedRepository } = props;
  const { prefix, repository, restricted, rules } = product;
  const label = productLabel(product, list.products);
  return (
    <SettingsLayout title={label} viewer={viewer} space={list} current={settingsPath.product(prefix)}>
      <h1>{product.name}</h1>
      <p class="soft">
        <span class="id">{prefix}</span>
        {restricted && " · Restricted"} · {rules === 0 ? "No Rules yet" : <a href={withQuery("/", { ...noFilter, product: prefix })}>{rules === 1 ? "1 Rule" : `${rules} Rules`}</a>}
      </p>
      {notice && <Outcome notice={notice} url={settingsPath.product(prefix)} />}
      {administers && (
        <details open={refused !== undefined}>
          <summary class="button small" aria-label={`Change name and prefix of ${label}`}>
            Change name and prefix
          </summary>
          <ProductForm action={`/products/${prefix}`} id={prefix} values={product} about={label} fixedPrefix={rules > 0} refused={refused} send="Save" />
        </details>
      )}
      <section class="part" aria-labelledby="repository">
        <h2 id="repository">Repository</h2>
        <p>
          {repository ? (
            <>
              <a href={`https://github.com/${repository.name}`}>{repository.name}</a>, connected by {repository.connectedBy}
            </>
          ) : (
            "No repository, so its Rules show no marks"
          )}
        </p>
        {administers && <RepositoryForms product={product} label={label} refused={refusedRepository} />}
        {repository && <Autolink repository={repository.name} prefix={prefix} origin={origin} />}
      </section>
      {checks && <PullRequestCheck product={product} label={label} administers={administers} sharing={checks.sharing} />}
      <section class="part" aria-labelledby="visibility">
        <h2 id="visibility">Who sees it</h2>
        <p>{restricted ? "Restricted: only the people included in it, and whoever administers the whole space, see it." : "Everyone in the whole space sees it."}</p>
        {administers && <RestrictionForm product={product} label={label} />}
      </section>
      <section class="part" aria-labelledby="withdrawal">
        <h2 id="withdrawal">Withdrawing an approval</h2>
        <p>{withdrawalText(label, product.withdrawUntil)}</p>
        {administers && <WithdrawalForm product={product} label={label} />}
      </section>
      <People {...props} label={label} />
    </SettingsLayout>
  );
}

// renamed: the person just saved the name. refused: the name Rulark refused, and why. canEmail: whether this Rulark can send
// the links that confirm a deletion. notice: the outcome of a step of the deletion.
export function SpacePage({ viewer, list, canEmail, renamed, refused, notice }: { viewer: SettingsViewer; list: MemberList; canEmail: boolean; renamed?: boolean; refused?: { typed: string; text: string }; notice?: SettingsNotice }) {
  const { id, space, deletesAt, canceled } = list;
  // A Rulark where nobody signs in has no member to email.
  const signedIn = viewer.spaces.length > 0;
  return (
    <SettingsLayout title="Space" viewer={viewer} space={list} current={settingsPath.space(id)}>
      <h1>{space}</h1>
      <p class="soft">The name of this space. Its products and members are on the other pages.</p>
      {renamed && <Outcome notice={{ text: `This space is now named ${space}.` }} url={settingsPath.space(id)} />}
      {notice && <Outcome notice={notice} url={settingsPath.space(id)} />}
      {!deletesAt && canceled && (
        <p class="soft">
          {canceled.by} canceled the deletion of this space on <Time at={canceled.at} />.
        </p>
      )}
      {list.administers && signedIn && (
        <details open={refused !== undefined}>
          <summary class="button small">Rename the space</summary>
          <form class="fields" method="post" action={`/spaces/${id}/name`} autocomplete="off">
            <TextInput id="space-name" name="name" label="Name of the space" value={refused?.typed ?? space} error={refused?.text} />
            <div class="send">
              <button type="submit" class="button main">
                Save the name
              </button>
            </div>
          </form>
        </details>
      )}
      {list.deletes && (
        <>
          <h2>Data</h2>
          <p>A JSON file with every product and Rule of this space, with their history.</p>
          <p>
            <a href={`/settings/space/data.json?space=${list.id}`}>
              Download this space
            </a>
          </p>
        </>
      )}
      {list.deletes && signedIn && (deletesAt ? <FrozenActions spaceId={id} space={space} canEmail={canEmail} /> : <DeleteForm spaceId={id} space={space} canEmail={canEmail} />)}
    </SettingsLayout>
  );
}

function DeleteForm({ spaceId, space, canEmail }: { spaceId: number; space: string; canEmail: boolean }) {
  return (
    <section class="part" aria-labelledby="delete">
      <h2 id="delete">Delete the space</h2>
      {canEmail ? (
        <details>
          <summary class="button small">Delete {space}</summary>
          <form method="post" action={`/spaces/${spaceId}/delete`} data-once>
            <p>
              Rulark emails you a link to confirm. Then the space takes no changes for {FROZEN_DAYS} days, everyone who administers it is told, and then its products, Rules, members and invites are erased. The prefixes of its products stay
              reserved.
            </p>
            <button type="submit" class="button main">
              Email me the link to delete {space}
            </button>
          </form>
        </details>
      ) : (
        <p>This Rulark sends no email, so {space} cannot be deleted from this page. Ask whoever operates this Rulark to delete it.</p>
      )}
    </section>
  );
}

function FrozenActions({ spaceId, space, canEmail }: { spaceId: number; space: string; canEmail: boolean }) {
  return (
    <>
      <form method="post" action={`/spaces/${spaceId}/keep`} data-once>
        <button type="submit" class="button main">
          Cancel the deletion
        </button>
      </form>
      {canEmail && (
        <details>
          <summary class="button small">Delete now, without waiting</summary>
          <form class="fields" method="post" action={`/spaces/${spaceId}/delete-now`} autocomplete="off" data-once>
            <label>
              Type {space} to delete it now
              <input type="text" name="name" required />
            </label>
            <p class="soft">Rulark emails you a second link. Opening it and confirming erases the space at once.</p>
            <div class="send">
              <button type="submit" class="button main">
                Email me the link
              </button>
            </div>
          </form>
        </details>
      )}
    </>
  );
}

export function NewProductPage({ viewer, list, refused }: { viewer: SettingsViewer; list: MemberList; refused?: RefusedProduct }) {
  return (
    <SettingsLayout title="Register a product" viewer={viewer} space={list} current={settingsPath.register(list.id)}>
      <h1>Register a product</h1>
      {list.products.length === 0 && <p>No product yet. {list.administers ? "Register one, and your agent can write its Rules." : "Someone with the Administers role registers the first one."}</p>}
      {list.administers ? (
        <ProductForm action="/products" id="new" refused={refused} send="Register" space={list.id} />
      ) : (
        <p class="soft">Only a person with the Administers role on the whole space registers products.</p>
      )}
    </SettingsLayout>
  );
}

// What to type in the autolink settings of the repository, so that an id written on GitHub links to its Rule (RULARK-113).
function Autolink({ repository, prefix, origin }: { repository: string; prefix: string; origin: string }) {
  return (
    <>
      <h3>GitHub autolink</h3>
      <p class="soft">
        With it, an id such as {prefix}-12 in a pull request, issue or commit links to the Rule. Add one in the{" "}
        <a href={`https://github.com/${repository}/settings/key_links`}>autolink settings of {repository}</a>, with these values:
      </p>
      <dl class="facts">
        <dt>Format</dt>
        <dd>Numeric</dd>
        <dt>Reference prefix</dt>
        <dd>{prefix}-</dd>
        <dt>Target URL</dt>
        <dd>
          {origin}/rules/{prefix}-{"<num>"}
        </dd>
      </dl>
    </>
  );
}

// Everyone who sees the product, with their roles on it (RULARK-110).
function People({ list, product, administers, you, refusedPeople, label }: ProductPageProps & { label: string }) {
  const sees = list.members.filter((m) => memberSees(m, product));
  const others = list.members.filter((m) => !sees.includes(m));
  const refusedOf = (member: SeenMember) => (refusedPeople?.member === member.userId ? refusedPeople : undefined);
  const added = others.find((m) => refusedOf(m));
  return (
    <section class="part" aria-labelledby="people">
      <h2 id="people">People with access</h2>
      {list.members.length === 0 && <p>Nobody signs in to this Rulark, so it has no members.</p>}
      <ul class="people">
        {sees.map((member) => (
          <li>
            <h3>
              {member.login}
              {member.userId === you && " (you)"}
            </h3>
            <RolesOn member={member} prefix={product.prefix} />
            {administers && (
              <details open={refusedOf(member) !== undefined}>
                <summary class="button small" aria-label={`Change roles of ${member.login} on ${label}`}>
                  Change roles
                </summary>
                <ProductRolesForm spaceId={list.id} member={member} prefix={product.prefix} label={label} refused={refusedOf(member)} />
              </details>
            )}
          </li>
        ))}
      </ul>
      {administers && others.length > 0 && <AddPersonForm spaceId={list.id} others={others} prefix={product.prefix} label={label} refused={added ? refusedOf(added) : undefined} />}
    </section>
  );
}

function RolesOn({ member, prefix }: { member: SeenMember; prefix: string }) {
  const onProduct = member.products.find((p) => p.product.prefix === prefix)?.roles ?? [];
  const given = roles.flatMap((role) => [
    ...member.roles.filter((r) => r.role === role).map(() => ({ role, where: "space" })),
    ...onProduct.filter((r) => r.role === role).map(() => ({ role, where: "product" })),
  ]);
  if (given.length === 0) return <p class="soft">No role</p>;
  return (
    <ul class="roles">
      {given.map(({ role, where }) => (
        <li>
          {roleNames[role]} <span class="soft">given on the {where}</span>
        </li>
      ))}
    </ul>
  );
}

function ProductRolesForm({ spaceId, member, prefix, label, refused }: { spaceId: number; member: SeenMember; prefix: string; label: string; refused: RefusedMembersForm | undefined }) {
  const own: Role[] | undefined = member.products.find((p) => p.product.prefix === prefix)?.roles.map((r) => r.role);
  return (
    <form class="fields" method="post" action={`/members/${member.userId}/products/${prefix}`} autocomplete="off">
      <HiddenFields fields={{ space: String(spaceId) }} />
      {refused && <Refusal text={refused.text} />}
      {own && <HiddenFields fields={{ was: "included" }} />}
      {own?.map((role) => (
        <input type="hidden" name="shown" value={role} />
      ))}
      <label class="tick">
        <input type="checkbox" name="included" value="yes" checked={refused ? refused.included : own !== undefined} />
        <span>
          Included <span class="soft">{member.whole ? `Sees ${label} also while it is restricted` : `Sees ${label}`}. Any role below includes the person too</span>
        </span>
      </label>
      <RoleTicks legend={`Roles of ${member.login} on ${label}`} ticked={refused?.ticked ?? own ?? []} />
      {/* Said to every administrator in the same words, so it tells nothing about products they do not see (RULARK-114). */}
      {own && !member.whole && <p class="soft">With Included and every role unticked, {member.login} also leaves the space if {label} is the only product they are in.</p>}
      <div class="send">
        <button type="submit" class="button main" aria-label={`Save roles of ${member.login} on ${label}`}>
          Save
        </button>
      </div>
    </form>
  );
}

// For the members who do not see the product.
function AddPersonForm({ spaceId, others, prefix, label, refused }: { spaceId: number; others: SeenMember[]; prefix: string; label: string; refused: RefusedMembersForm | undefined }) {
  return (
    <details open={refused !== undefined}>
      <summary class="button small">Add a person to {label}</summary>
      <form class="fields" method="post" action={`/products/${prefix}/people`} autocomplete="off">
        <HiddenFields fields={{ space: String(spaceId) }} />
        {refused && <Refusal text={refused.text} />}
        <label>
          Member
          <select name="member" required>
            <option value="">Choose a member</option>
            {others.map((member) => (
              <option value={member.userId} selected={refused?.member === member.userId}>
                {member.login}
              </option>
            ))}
          </select>
        </label>
        <RoleTicks legend={`Roles on ${label}`} ticked={refused?.ticked ?? []} />
        <div class="send">
          <button type="submit" class="button main">
            Add to {label}
          </button>
        </div>
      </form>
    </details>
  );
}

// The two cases in which a team chooses what the check does (RULARK-204, RULARK-212).
function PullRequestCheck({ product, label, administers, sharing }: { product: ProductPageProps["product"]; label: string; administers: boolean; sharing: string[] }) {
  const { prefix, repository, checkPassesOlderVersions: passesOlder, checkFailsWithoutRule: failsWithoutRule } = product;
  const choice = (name: string, value: string, text: string, chosen: boolean, describedBy?: string) => (
    <label class="tick">
      <input type="radio" name={name} value={value} checked={chosen} aria-describedby={describedBy} />
      <span>{text}</span>
    </label>
  );
  return (
    <section class="part" aria-labelledby="check">
      <h2 id="check">Pull request check</h2>
      {!repository && <p>Without a repository, no pull request is checked for {label}.</p>}
      <p>A pull request that builds a version older than the newest approved one {passesOlder ? "passes with a warning" : "fails"}.</p>
      <p>A pull request that names no Rule {failsWithoutRule ? "fails" : "passes"}.</p>
      {administers && (
        <details>
          <summary class="button small" aria-label={`Change the pull request check of ${label}`}>
            Change
          </summary>
          <form class="fields" method="post" action={`/products/${prefix}/check`} autocomplete="off">
            <fieldset class="ticks">
              <legend>A version older than the newest approved one</legend>
              {choice("olderVersion", "fail", "Fails", !passesOlder)}
              {choice("olderVersion", "pass", "Passes with a warning", passesOlder)}
            </fieldset>
            <fieldset class="ticks">
              <legend>A pull request that names no Rule</legend>
              {choice("noRule", "pass", "Passes", !failsWithoutRule)}
              {choice("noRule", "fail", "Fails", failsWithoutRule, repository ? "check-reach" : undefined)}
              {repository && (
                <p class="soft" id="check-reach">
                  Fails applies to every pull request of {repository.name}
                  {sharing.length > 0 && `, those of ${sharing.join(" and ")} included`}.
                </p>
              )}
            </fieldset>
            <div class="send">
              <button type="submit" class="button main" aria-label={`Save the pull request check of ${label}`}>
                Save
              </button>
            </div>
          </form>
        </details>
      )}
    </section>
  );
}

function RestrictionForm({ product, label }: { product: ProductPageProps["product"]; label: string }) {
  const { prefix, restricted } = product;
  return (
    <details>
      <summary class="button small" aria-label={restricted ? `Remove restriction of ${label}` : `Restrict ${label}`}>
        {restricted ? "Remove restriction" : "Restrict"}
      </summary>
      <form method="post" action={`/products/${prefix}/restriction`}>
        <HiddenFields fields={{ restricted: restricted ? "no" : "yes" }} />
        <p>
          {restricted
            ? `Everyone in the whole space, and their agents, will see ${label} and its Rules at once.`
            : `Only the people included in ${label}, and whoever administers the whole space, will see it. The others and their agents stop seeing it at once.`}
        </p>
        <button type="submit" class="button main">
          {restricted ? `Show ${label} to everyone` : `Restrict ${label}`}
        </button>
      </form>
    </details>
  );
}

const withdrawalChoices: Record<WithdrawalLimit, string> = { taken: "Until someone takes it to build", merged: "Until it is Merged", always: "At any time" };

export function withdrawalText(label: string, until: WithdrawalLimit): string {
  return `The approval of a version of ${label} can be withdrawn ${withdrawalChoices[until].replace(/^./, (first) => first.toLowerCase())}.`;
}

function WithdrawalForm({ product, label }: { product: ProductPageProps["product"]; label: string }) {
  const { prefix, withdrawUntil } = product;
  return (
    <details>
      <summary class="button small" aria-label={`Change until when an approval of ${label} can be withdrawn`}>
        Change
      </summary>
      <form class="fields" method="post" action={`/products/${prefix}/withdrawal`}>
        <fieldset class="ticks">
          <legend>An approval can be withdrawn</legend>
          {withdrawalLimits.map((until) => (
            <label>
              <input type="radio" name="until" value={until} checked={until === withdrawUntil} required /> {withdrawalChoices[until]}
            </label>
          ))}
        </fieldset>
        <div class="send">
          <button type="submit" class="button main">
            Save
          </button>
        </div>
      </form>
    </details>
  );
}

function RepositoryForms({ product, label, refused }: { product: ProductPageProps["product"]; label: string; refused: RefusedRepository | undefined }) {
  const { prefix, repository } = product;
  const id = `${prefix}-repository`;
  const action = `/products/${prefix}/repository`;
  return (
    <details open={refused !== undefined}>
      <summary class="button small" aria-label={`${repository ? "Change repository of" : "Connect a repository to"} ${label}`}>
        {repository ? "Change repository" : "Connect a repository"}
      </summary>
      <form class="fields" method="post" action={action}>
        <TextInput
          id={id}
          name="repository"
          label="GitHub repository"
          value={refused?.typed ?? repository?.name}
          error={refused?.text}
          hint={
            <>
              As owner/name. Its own workflow also has to name this product: <a href="https://github.com/BetoFrega/rulark#connecting-a-repository">how to send the marks</a>.
            </>
          }
        />
        <div class="send">
          <button type="submit" class="button main" aria-label={`Connect to ${label}`}>
            Connect
          </button>
        </div>
      </form>
      {repository && (
        <form class="fields" method="post" action={`${action}/disconnect`}>
          <p class="soft">Without a repository, the Rules of {label} show no marks.</p>
          <div class="send">
            <button type="submit" class="button">
              Disconnect {repository.name} from {label}
            </button>
          </div>
        </form>
      )}
    </details>
  );
}

export function TextInput({ id, name, label, value, error, hint, capitals }: { id: string; name: string; label: string; value: string | undefined; error: string | undefined; hint?: Child; capitals?: boolean }) {
  const described = [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(" ");
  return (
    <div>
      <label for={id}>{label}</label>
      <input id={id} name={name} value={value} required autocomplete="off" autocapitalize={capitals ? "characters" : undefined} aria-describedby={described || undefined} aria-invalid={error ? "true" : undefined} autofocus={error !== undefined} />
      {error && (
        <p class="error" id={`${id}-error`}>
          <Icon name="refused" /> {error}
        </p>
      )}
      {hint && (
        <p class="soft" id={`${id}-hint`}>
          {hint}
        </p>
      )}
    </div>
  );
}

function ProductForm(props: { action: string; id: string; values?: Product; about?: string; fixedPrefix?: boolean; refused: RefusedProduct | undefined; send: string; space?: number }) {
  const { action, id, values, about, fixedPrefix, refused, send, space } = props;
  const shown = refused?.typed ?? values;
  const input = (field: keyof Product, label: string, hint?: string) => (
    <TextInput id={`${id}-${field}`} name={field} label={label} value={shown?.[field]} error={refused?.field === field ? refused.text : undefined} hint={hint} capitals={field === "prefix"} />
  );
  return (
    <form class="fields" method="post" action={action}>
      {space !== undefined && <HiddenFields fields={{ space: String(space) }} />}
      {input("name", "Name")}
      {/* A form opened before the first Rule can still send another prefix. */}
      {fixedPrefix ? (
        refused?.field === "prefix" ? (
          <p class="error" role="status" tabindex={-1} autofocus>
            <Icon name="refused" /> {refused.text}
          </p>
        ) : (
          <p class="soft">The prefix {values!.prefix} stays: the ids of its Rules start with it.</p>
        )
      ) : (
        input("prefix", "Prefix", "2 to 10 letters. It starts the id of each Rule, as in SHOP-001, and cannot change after the first Rule.")
      )}
      {!values && (
        <label class="tick">
          <input type="checkbox" name="restricted" value="yes" checked={refused?.restricted} />
          <span>
            Restricted <span class="soft">Only the people you include, and whoever administers the whole space, see it</span>
          </span>
        </label>
      )}
      <div class="send">
        <button type="submit" class="button main" aria-label={about && `${send}: ${about}`}>
          {send}
        </button>
      </div>
    </form>
  );
}
