import type { Marks } from "../core/marks";
import type { Rule, RuleVersion, Take } from "../core/rules";

// The bookshop whose Rules the home page shows, on the day after its 14-day refund period was merged and before
// production runs it.
const product = { name: "Bookshop", prefix: "SHOP" };
const proofs = "https://github.com/acme/bookshop";

function approved(number: number, day: string, text: { sentence: string; examples: string[]; reason: string; changeReason?: string }): RuleVersion {
  const version = { ...text, changeReason: text.changeReason ?? null, lowImpactBecause: null, lowImpactVia: null, number, createdAt: new Date(`${day}T13:05Z`), createdBy: "theo", createdVia: "asked" as const, approvedAt: new Date(`${day}T15:32Z`), approvedBy: "marina", approvalWithdrawals: [] };
  return { ...version, withdrawnAt: null, withdrawnBy: null, withdrawnVia: null, withdrawnReason: null, replacedAt: null, questions: [] };
}

function taken(toVersion: number, day: string): Take {
  return { fromVersion: toVersion === 1 ? null : toVersion - 1, toVersion, takenBy: "theo", takenVia: "step", takenAt: new Date(`${day}T08:45Z`), releasedBy: null, releasedVia: null, releasedAt: null, releaseReason: null, pullRequest: null, pullRequestBy: null, pullRequestVia: null };
}

const live: Marks = {
  merged: { version: 1, url: `${proofs}/pull/187`, outdated: false, approvalWithdrawn: false },
  deployed: { version: 1, url: `${proofs}/deployments/production`, outdated: false, approvalWithdrawn: false },
  tested: { version: 1, url: `${proofs}/actions/runs/102`, outdated: false, approvalWithdrawn: false },
};

function inEffect(id: string, area: string, sentence: string): Rule {
  const version = approved(1, "2026-11-02", { sentence, examples: [], reason: "" });
  return { id, product, area, priority: "normal", priorityBy: null, priorityVia: null, refinement: null, impactRaised: false, derivedFrom: null, status: "approved", place: "active", approved: version, pending: null, wasApproved: true, moves: [], takes: [taken(1, "2026-11-03")], marks: live };
}

const reason = "Customers buy more when they know they can return a book.";

export const refundPeriodBefore = approved(1, "2026-11-02", {
  sentence: "A customer can ask for a refund within 30 days of delivery.",
  examples: [],
  reason,
});

export const refundPeriod = approved(2, "2026-12-14", {
  sentence: "A customer can ask for a refund within 14 days of delivery, or 30 days when the book arrived damaged.",
  examples: [
    "Given a book delivered 14 days ago, when the customer asks for a refund, then the request is accepted.",
    "Given a book delivered 15 days ago, when the customer asks for a refund, then the request is refused.",
    "Given a book that arrived damaged 20 days ago, when the customer asks for a refund, then the request is accepted.",
  ],
  reason,
  changeReason: "Most late returns are books already read. Damaged books keep the longer period.",
});

export const refundRule: Rule = {
  ...inEffect("SHOP-004", "Refunds", refundPeriod.sentence),
  approved: refundPeriod,
  takes: [taken(1, "2026-11-03"), taken(2, "2026-12-15")],
  marks: {
    merged: { version: 2, url: `${proofs}/pull/214`, outdated: false, approvalWithdrawn: false },
    deployed: { ...live.deployed!, outdated: true },
    tested: { ...live.tested!, version: 2 },
  },
};

const giftCards = inEffect("SHOP-006", "Gift cards", "A gift card expires 24 months after it was bought.");

export const sampleRules: Rule[] = [
  { ...giftCards, status: "pending", approved: null, pending: { ...giftCards.approved!, approvedAt: null, approvedBy: null }, takes: [], marks: { merged: null, deployed: null, tested: null } },
  inEffect("SHOP-001", "Checkout", "An order is charged only when the bookshop confirms that every book in it is in stock."),
  inEffect("SHOP-002", "Checkout", "Shipping is free for orders of 40 euros or more."),
  inEffect("SHOP-003", "Refunds", "A refund never exceeds what the customer paid for the order."),
  refundRule,
  inEffect("SHOP-005", "Refunds", "A refund goes back to the payment method the customer used."),
];
