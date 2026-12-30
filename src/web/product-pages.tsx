import type { Child } from "hono/jsx";
import type { SpaceRef } from "../core/spaces";
import { type Product, productLabel, type ProductWithRepository } from "../core/products";
import { HiddenFields, Icon, SinglePage } from "./layout";
import { noFilter, withQuery } from "./rule-index";

// The form Rulark refused, with what the person typed, so they can correct it.
export interface RefusedProduct {
  // The prefix of the product being changed; undefined for the form that registers one.
  product?: string;
  typed: Product;
  restricted: boolean;
  field: keyof Product;
  text: string;
}

// The same for the form that connects a repository to a product.
export interface RefusedRepository {
  product: string;
  typed: string;
  text: string;
}

type ProductRow = ProductWithRepository & { rules: number; administers: boolean };

// administers: whether the person can register products; each product says whether they can change it.
export function ProductsPage({ space, products, administers, saved, refused, refusedRepository }: { space: SpaceRef; products: ProductRow[]; administers: boolean; saved?: string; refused?: RefusedProduct; refusedRepository?: RefusedRepository }) {
  return (
    <SinglePage title="Products" heading={`Products of ${space.name}`}>
      {saved && (
        <div class="message" role="status" tabindex={-1} autofocus data-url="/products">
          <Icon name="done" />
          <p>{saved}</p>
        </div>
      )}
      {products.length === 0 ? (
        <p>No product yet. {administers ? "Register one, and your agent can write its Rules." : "Someone with the Administers role registers the first one."}</p>
      ) : (
        <ul class="products">
          {products.map((product) => (
            <li>
              <h2>{product.name}</h2>
              <p class="soft">
                <span class="id">{product.prefix}</span>
                {product.restricted && " · Restricted"} · {product.rules === 0 ? "No Rules yet" : <a href={withQuery("/", { ...noFilter, product: product.prefix })}>{product.rules === 1 ? "1 Rule" : `${product.rules} Rules`}</a>}
              </p>
              <p class="soft">
                {product.repository ? (
                  <>
                    Repository <a href={`https://github.com/${product.repository.name}`}>{product.repository.name}</a>, connected by {product.repository.connectedBy}
                  </>
                ) : (
                  "No repository, so its Rules show no marks"
                )}
              </p>
              {product.administers && (
                <>
                  <details open={refused?.product === product.prefix}>
                    <summary class="button small" aria-label={`Change ${productLabel(product, products)}`}>
                      Change
                    </summary>
                    <ProductForm action={`/products/${product.prefix}`} id={product.prefix} values={product} about={productLabel(product, products)} fixedPrefix={product.rules > 0} refused={refused?.product === product.prefix ? refused : undefined} send="Save" />
                  </details>
                  <RepositoryForms product={product} label={productLabel(product, products)} refused={refusedRepository?.product === product.prefix ? refusedRepository : undefined} />
                  <RestrictionForm product={product} label={productLabel(product, products)} />
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {administers ? (
        <section class="register" aria-labelledby="register">
          <h2 id="register">Register a product</h2>
          <ProductForm space={space.id} action="/products" id="new" refused={refused?.product === undefined ? refused : undefined} send="Register" />
        </section>
      ) : (
        <p class="soft">Only a person with the Administers role on the whole space registers products.</p>
      )}
      <p>
        <a href="/">All Rules</a>
      </p>
    </SinglePage>
  );
}

function RestrictionForm({ product, label }: { product: ProductRow; label: string }) {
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
            : `Only the people included in ${label}, and whoever administers the whole space, will see it. The others and their agents stop seeing it at once.`}{" "}
          <a href="/members">See who is included</a>.
        </p>
        <button type="submit" class="button main">
          {restricted ? `Show ${label} to everyone` : `Restrict ${label}`}
        </button>
      </form>
    </details>
  );
}

function RepositoryForms({ product, label, refused }: { product: ProductRow; label: string; refused: RefusedRepository | undefined }) {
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

function ProductForm(props: { space?: number; action: string; id: string; values?: Product; about?: string; fixedPrefix?: boolean; refused: RefusedProduct | undefined; send: string }) {
  const { space, action, id, values, about, fixedPrefix, refused, send } = props;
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
