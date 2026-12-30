import type { RolesIn } from "../core/access";
import { type Product, productLabel } from "../core/products";
import type { Rule } from "../core/rules";
import { groups, noFilter, rulePath, withQuery } from "./rule-index";

// What the web app shows at its own address in place of a Rule: what waits for approval in each product (RULARK-214).
export function WaitingPane({ rules, products, rolesIn }: { rules: Rule[]; products: Product[]; rolesIn: RolesIn }) {
  const rows = products
    .map((product) => ({ product, waiting: rules.filter((r) => r.product.prefix === product.prefix && groups[0].holds(r)), approves: rolesIn(product.prefix).has("approves") }))
    .sort((a, b) => b.waiting.length - a.waiting.length);
  const total = (of: typeof rows) => of.reduce((sum, row) => sum + row.waiting.length, 0);
  const yours = total(rows.filter((row) => row.approves));
  return (
    <div class="queues">
      <h1>{yours > 0 ? waits(yours, "you") : total(rows) > 0 ? waits(total(rows), "approval") : "Nothing waits for approval"}</h1>
      <p class="soft">Agents build a Rule only after a person approves it.</p>
      <ul>
        {rows.map(({ product, waiting, approves }) => (
          <li>
            <div>
              <a href={withQuery("/", { ...noFilter, product: product.prefix })}>{productLabel(product, products)}</a>
              <span class="soft">{waiting.length === 0 ? "Nothing waiting" : `${waiting.length} waiting for ${approves ? "you" : "approval"}`}</span>
            </div>
            {approves && waiting[0] && (
              <a class="button" href={rulePath(waiting[0].id, { ...noFilter, product: product.prefix })}>
                Review {waiting.length}
                <span class="hidden-text"> in {productLabel(product, products)}</span>
              </a>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function waits(count: number, whom: "you" | "approval"): string {
  return count === 1 ? `1 Rule waits for ${whom}` : `${count} Rules wait for ${whom}`;
}
