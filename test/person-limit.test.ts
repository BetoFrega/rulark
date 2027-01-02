import { afterEach, describe, expect, it, vi } from "vitest";
import { personLimits } from "#test-env";
import { limitByPerson, PersonLimit } from "../src/entry/person-limit";

describe("the limit of requests of a person", () => {
  afterEach(() => vi.useRealTimers());

  it("accepts 60 of the web app in any minute, and a refused one takes no place (RULARK-033 v4)", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: 0 });
    const stored = new Map<string, unknown>();
    let alarm = 0;
    const limit = new PersonLimit({ storage: { get: async <T>(key: string) => stored.get(key) as T | undefined, put: async (key, value) => void stored.set(key, value), setAlarm: async (at) => void (alarm = at), deleteAll: async () => stored.clear() } });
    const wait = async (at: number) => {
      vi.setSystemTime(at);
      return Number(await (await limit.fetch("https://person-limit/web")).text());
    };
    for (let n = 0; n < 60; n++) expect(await wait(n * 500)).toBe(0);
    expect(await wait(30_000)).toBe(30);
    expect(await wait(59_999)).toBe(1);
    // The first one leaves the minute, and only it.
    expect(await wait(60_000)).toBe(0);
    expect(await wait(60_001)).toBe(1);
    // A minute after the last accepted request, everything about the person is erased.
    expect(alarm).toBe(120_000);
    await limit.alarm();
    expect(stored.size).toBe(0);
  });

  it.runIf(personLimits)("counts the agents of each person apart from their web app, on Durable Objects in the Workers runtime (RULARK-033 v4)", async () => {
    const limit = limitByPerson(personLimits!);
    for (let n = 0; n < 120; n++) expect(await limit("ana", "agents")).toBe(0);
    expect(await limit("ana", "agents")).toBeGreaterThan(0);
    for (let n = 0; n < 60; n++) expect(await limit("ana", "web")).toBe(0);
    expect(await limit("ana", "web")).toBeGreaterThan(0);
    expect(await limit("bruno", "web")).toBe(0);
  });
});
