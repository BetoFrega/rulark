import type { Child } from "hono/jsx";
import { type Product, productLabel } from "../core/products";
import type { Rule } from "../core/rules";
import { Icon, type IconName } from "./layout";
import { type Filter, matches, withQuery } from "./rule-index";

const switches = [
  { by: "openQuestions", icon: "question", name: "Open questions" },
  { by: "agentWrote", icon: "agent", name: "Agent wrote unasked" },
  { by: "markedForRefinement", icon: "refine", name: "To refine" },
] as const;

const codeChoices = [
  { code: "found", name: "Agent says in code" },
  { code: "not-found", name: "Not said in code" },
] as const;

// The bar that stays above the list of Rules: the menus that narrow it, and each filter that is on with the X that ends it.
export function FilterBar({ rules, products, filter }: { rules: Rule[]; products: Product[]; filter: Filter }) {
  // Each Rule once, though the list can show it twice.
  const count = (change: Partial<Filter>) => rules.filter((r) => matches(r, { ...filter, ...change })).length;
  const chosen = products.find((p) => p.prefix === filter.product);
  const product = chosen ? productLabel(chosen, products) : filter.product;
  const on = switches.filter(({ by }) => filter[by]);
  return (
    <div class="filterbar">
      {products.length > 1 && (
        <Menu
          label={
            <>
              <span class="hidden-text">Product: </span>
              <span class="chosen">{product || "All products"}</span>
            </>
          }
        >
          {[{ label: "All products", prefix: "" }, ...products.map((p) => ({ label: productLabel(p, products), prefix: p.prefix }))].map(({ label, prefix }) => (
            <Choice href={withQuery("/", { ...filter, product: prefix, everyProduct: prefix ? "" : products[0]!.prefix, area: "" })} chosen={filter.product === prefix} label={label} count={count({ product: prefix, area: "" })} />
          ))}
        </Menu>
      )}
      <Menu label="Filter">
        {switches.map(({ by, icon, name }) => (
          <Choice href={withQuery("/", { ...filter, [by]: !filter[by] })} chosen={filter[by]} icon={icon} label={name} count={count({ [by]: true })} />
        ))}
        {codeChoices.map(({ code, name }) => (
          <Choice href={withQuery("/", { ...filter, code: filter.code === code ? "" : code })} chosen={filter.code === code} icon="build" label={name} count={count({ code })} />
        ))}
      </Menu>
      {filter.area && (
        <a class="chip on" href={withQuery("/", { ...filter, area: "" })}>
          <span class="area">Area {filter.area}</span>
          <RemoveMark />
        </a>
      )}
      {codeChoices.map(
        ({ code, name }) =>
          filter.code === code && (
            <a class="chip on" href={withQuery("/", { ...filter, code: "" })}>
              <Icon name="build" />
              {`${name} ${count({})}`}
              <RemoveMark />
            </a>
          ),
      )}
      {on.map(({ by, icon, name }) => (
        <a class="chip on" href={withQuery("/", { ...filter, [by]: false })}>
          <Icon name={icon} />
          {`${name} ${count({})}`}
          <RemoveMark />
        </a>
      ))}
    </div>
  );
}

// A list of links that opens from a button, so it takes the same room however long it is, and works without the script.
function Menu({ label, children }: { label: Child; children: Child }) {
  return (
    <details class="picker">
      <summary class="chip">
        {label}
        <Icon name="chevron" />
      </summary>
      <ul>{children}</ul>
    </details>
  );
}

function Choice({ href, chosen, icon, label, count }: { href: string; chosen: boolean; icon?: IconName; label: string; count: number }) {
  return (
    <li>
      <a href={href} aria-current={chosen ? "true" : undefined}>
        {icon && <Icon name={icon} />}
        <span>{label}</span> <span class="count">{count}</span>
      </a>
    </li>
  );
}

// After the name of a filter that is on: an X stands for removing it, and a screen reader says so in words.
function RemoveMark() {
  return (
    <>
      <span aria-hidden="true">✕</span>
      <span class="hidden-text">, remove filter</span>
    </>
  );
}
