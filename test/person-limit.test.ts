import { afterEach, describe, expect, it, vi } from "vitest";
import { personLimits } from "#test-env";
import { limitByPerson, PersonLimit } from "../src/entry/person-limit";

describe("the limit of requests of a person", () => {
  afterEach(() => vi.useRealTimers());

  it("accepts 60 in any minute, and a refused one takes no place (RULARK-033 v2)", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 0 });
    const stored = new Map<string, unknown>();
    const limit = new PersonLimit({ storage: { get: async <T>(key: string) => stored.get(key) as T | undefined, put: async (key, value) => void stored.set(key, value) } });
    const wait = async (at: number) => {
      vi.setSystemTime(at);
      return Number(await (await limit.fetch()).text());
    };
    for (let n = 0; n < 60; n++) expect(await wait(n * 500)).toBe(0);
    expect(await wait(30_000)).toBe(30);
    expect(await wait(59_999)).toBe(1);
    // The first one leaves the minute, and only it.
    expect(await wait(60_000)).toBe(0);
    expect(await wait(60_001)).toBe(1);
  });

  it.runIf(personLimits)("counts each person on their own Durable Object in the Workers runtime", async () => {
    const limit = limitByPerson(personLimits!);
    for (let n = 0; n < 60; n++) expect(await limit("ana")).toBe(0);
    expect(await limit("ana")).toBeGreaterThan(0);
    expect(await limit("bruno")).toBe(0);
  });
});
