import { expect, test } from "vitest";
import { approvalEmail } from "../src/web/approval-email";

const now = new Date("2027-01-20T04:17:00Z");
const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
const version = (area: string, days: number) => ({ space: "Acme", product: "Shop", area, since: ago(days) });

test("the email says what waits in each Area and for how long, the longest wait first (RULARK-333)", () => {
  const { text } = approvalEmail({ to: "ana@example.com", baseUrl: "https://rulark.test", versions: [version("Login", 2), version("Checkout", 3), version("Checkout", 12)], now });
  expect(text).toContain("- Acme · Shop · Checkout: 2, oldest 12 days\n- Acme · Shop · Login: 1, oldest 2 days");
});
