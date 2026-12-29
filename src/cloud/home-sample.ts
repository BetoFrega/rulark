import type { Marks } from "../core/marks";
import type { Rule, RuleVersion } from "../core/rules";

// The bookshop whose Rule the home page shows: an agent changed the refund period, and marina questioned it instead of
// approving it. The other two are the same Rule after the visitor approves or withdraws
// the change.
const product = { name: "Bookshop", prefix: "SHOP" };
const proofs = "https://github.com/acme/bookshop";
const reason = "Customers buy more when they know they can return a book.";
const neverMoved = { withdrawnAt: null, withdrawnBy: null, withdrawnVia: null, withdrawnReason: null, replacedAt: null };

const approved: RuleVersion = {
  number: 1,
  sentence: "A customer can ask for a refund within 30 days of delivery.",
  examples: ["Given a book delivered 30 days ago, when the customer asks for a refund, then the request is accepted."],
  reason,
  changeReason: null,
  createdAt: new Date("2026-11-02T13:05Z"), createdBy: "theo", createdVia: "asked",
  approvedAt: new Date("2026-11-02T15:32Z"), approvedBy: "marina",
  ...neverMoved,
  questions: [],
};

const pending: RuleVersion = {
  number: 2,
  sentence: "A customer can ask for a refund within 14 days of delivery.",
  examples: ["Given a book delivered 14 days ago, when the customer asks for a refund, then the request is accepted."],
  reason,
  changeReason: "Most late returns are books already read.",
  createdAt: new Date("2026-12-15T09:12Z"), createdBy: "theo", createdVia: "unasked",
  approvedAt: null, approvedBy: null,
  ...neverMoved,
  questions: [{ id: 1, reason: "Christmas gifts are opened after 14 days. Do we refuse them?", askedBy: "marina", askedVia: "web", askedAt: new Date("2026-12-15T10:40Z"), answer: null, answeredBy: null, answeredVia: null, answeredAt: null }],
};

const marks: Marks = {
  merged: { version: 1, url: `${proofs}/pull/187`, outdated: false },
  deployed: { version: 1, url: `${proofs}/deployments/production`, outdated: false },
  tested: { version: 1, url: `${proofs}/actions/runs/102`, outdated: false },
};

export const refundRule: Rule = {
  id: "SHOP-004", product, area: "Refunds", priority: "normal", priorityBy: null, priorityVia: null, refinement: null,
  status: "approved", place: "active", moves: [], approved, pending, takes: [], marks,
};

export const refundRuleApproved: Rule = {
  ...refundRule,
  approved: { ...pending, approvedAt: new Date("2026-12-15T11:02Z"), approvedBy: "you" },
  pending: null,
  marks: { merged: { ...marks.merged!, outdated: true }, deployed: { ...marks.deployed!, outdated: true }, tested: { ...marks.tested!, outdated: true } },
};

export const refundRuleWithdrawn: Rule = { ...refundRule, pending: null };

function other(number: number, area: string, sentence: string, more: { pending?: Partial<RuleVersion>; number?: number; marks?: Marks }): Rule {
  const version: RuleVersion = { ...approved, number: more.number ?? 1, sentence, examples: [], createdAt: new Date("2026-11-02T13:05Z") };
  const waits = more.pending !== undefined;
  return {
    ...refundRule,
    id: `SHOP-${String(number).padStart(3, "0")}`,
    area,
    status: waits ? "pending" : "approved",
    approved: waits ? null : version,
    pending: waits ? { ...version, approvedAt: null, approvedBy: null, ...more.pending } : null,
    marks: more.marks ?? noMarks,
  };
}

const noMarks: Marks = { merged: null, deployed: null, tested: null };
// The list of the bookshop: Rules at each point between waiting and deployed.
export const shopRules: Rule[] = [
  refundRule,
  other(9, "Gift cards", "A gift card never expires.", { pending: { createdVia: "unasked" } }),
  other(10, "Gift cards", "A customer can pay part of an order with a gift card.", { pending: { createdVia: "asked" } }),
  other(1, "Prices", "The price at checkout is the price the customer saw on the book’s page.", { marks }),
  other(2, "Prices", "Only a manager can give a discount above 20%.", { marks: { ...marks, deployed: null } }),
  other(6, "Shipping", "Orders of $50 or more ship for free.", { number: 2, marks: { merged: { ...marks.merged!, version: 2 }, tested: { ...marks.tested!, version: 2 }, deployed: { ...marks.deployed!, outdated: true } } }),
];
