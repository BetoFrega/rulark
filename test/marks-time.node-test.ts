import { describe, expect, it } from "vitest";
import { isMerged, marksOf } from "../src/core/marks";

// Every page of the web app works out the marks of every Rule in the space, so one Rule's share of the work must stay small however
// many pull requests a repository has reported. Production had about 600 Rules and 700 pull requests on 2026-12-31.
// A Node test: inside the Workers runtime the clock does not move while code runs.
describe("how long the marks take", () => {
  it("works out the marks of 1,000 Rules over 1,000 merged pull requests in under 250 ms", () => {
    const pullRequests = Array.from({ length: 1000 }, (_, i) => ({ number: i + 1, mergedAt: "2026-01-01T00:00:00Z", implements: [{ rule: i + 1, version: 1 }] }));
    const evidence = { url: "https://github.com/acme/shop", pullRequests, deployed: new Set(pullRequests.map((p) => p.number)), tests: undefined };
    const version = { number: 1, approvedAt: new Date(), approvalWithdrawals: [] };
    const rules = pullRequests.map((_, i) => ({ row: i + 1, takes: [{ toVersion: 1, releasedAt: null, pullRequest: null }], versions: [version] }));
    const started = performance.now();
    const marks = rules.map((rule) => {
      isMerged(rule as never, evidence, version as never);
      return marksOf(rule as never, evidence, 1);
    });
    expect(performance.now() - started).toBeLessThan(250);
    expect(marks.at(-1)?.deployed?.version).toBe(1);
  });
});
