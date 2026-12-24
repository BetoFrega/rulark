import { type Product, productLabel } from "../core/products";
import { Icon, SinglePage } from "./layout";
import { noFilter, withQuery } from "./rule-index";

// The form Rulark refused, with what the person typed, so they can correct it.
export interface RefusedProduct {
  // The prefix of the product being changed; undefined for the form that registers one.
  product?: string;
  typed: Product;
  field: keyof Product;
  text: string;
}

type ProductRow = Product & { rules: number };

export function ProductsPage({ products, saved, refused }: { products: ProductRow[]; saved?: string; refused?: RefusedProduct }) {
  return (
    <SinglePage title="Products">
      {saved && (
        <div class="message" role="status" tabindex={-1} autofocus data-url="/products">
          <Icon name="done" />
          <p>{saved}</p>
        </div>
      )}
      {products.length === 0 ? (
        <p>No product yet. Register one, and your agent can write its Rules.</p>
      ) : (
        <ul class="products">
          {products.map((product) => (
            <li>
              <h2>{product.name}</h2>
              <p class="soft">
                <span class="id">{product.prefix}</span> · {product.rules === 0 ? "No Rules yet" : <a href={withQuery("/", { ...noFilter, product: product.prefix })}>{product.rules === 1 ? "1 Rule" : `${product.rules} Rules`}</a>}
              </p>
              <details open={refused?.product === product.prefix}>
                <summary class="button small" aria-label={`Change ${productLabel(product, products)}`}>
                  Change
                </summary>
                <ProductForm action={`/products/${product.prefix}`} id={product.prefix} values={product} about={productLabel(product, products)} fixedPrefix={product.rules > 0} refused={refused?.product === product.prefix ? refused : undefined} send="Save" />
              </details>
            </li>
          ))}
        </ul>
      )}
      <section class="register" aria-labelledby="register">
        <h2 id="register">Register a product</h2>
        <ProductForm action="/products" id="new" refused={refused?.product === undefined ? refused : undefined} send="Register" />
      </section>
      <p>
        <a href="/">All Rules</a>
      </p>
    </SinglePage>
  );
}

function ProductForm(props: { action: string; id: string; values?: Product; about?: string; fixedPrefix?: boolean; refused: RefusedProduct | undefined; send: string }) {
  const { action, id, values, about, fixedPrefix, refused, send } = props;
  const shown = refused?.typed ?? values;
  const input = (field: keyof Product, label: string, hint?: string) => {
    const error = refused?.field === field ? refused.text : undefined;
    const described = [error && `${id}-${field}-error`, hint && `${id}-${field}-hint`].filter(Boolean).join(" ");
    return (
      <div>
        <label for={`${id}-${field}`}>{label}</label>
        <input id={`${id}-${field}`} name={field} value={shown?.[field]} required autocomplete="off" autocapitalize={field === "prefix" ? "characters" : undefined} aria-describedby={described || undefined} aria-invalid={error ? "true" : undefined} autofocus={error !== undefined} />
        {error && (
          <p class="error" id={`${id}-${field}-error`}>
            <Icon name="refused" /> {error}
          </p>
        )}
        {hint && (
          <p class="soft" id={`${id}-${field}-hint`}>
            {hint}
          </p>
        )}
      </div>
    );
  };
  return (
    <form class="fields" method="post" action={action}>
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
      <div class="send">
        <button type="submit" class="button main" aria-label={about && `${send}: ${about}`}>
          {send}
        </button>
      </div>
    </form>
  );
}
