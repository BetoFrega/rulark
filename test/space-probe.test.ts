import pg from "pg";
import { afterEach, beforeEach, expect, it } from "vitest";
import { clientConfig } from "#test-env";
import { mayProbe, probeSpaces, SPACE_PROBE_PATH } from "../src/space-probe";

let client: pg.Client;
beforeEach(async () => {
  client = new pg.Client(clientConfig());
  await client.connect();
});
afterEach(() => client.end());

it("keeps two spaces apart and leaves nothing behind", async () => {
  const checks = await probeSpaces(client);
  for (const kind of ["ownRole", "sharedRole"]) {
    expect(checks[`${kind}: writes the other space`]).toMatchObject({ refused: "42501" });
    expect(checks[`${kind}: reads people`]).toMatchObject({ refused: "42501" });
    expect(checks[`${kind}: creates a schema`]).toMatchObject({ refused: "42501" });
  }
  expect(checks["ownRole: writes and reads its space"]).toMatchObject({ notes: 1 });
  expect(checks["sharedRole: writes and reads its space"]).toMatchObject({ notes: 2 });
  expect(checks["ownRole: reads the other space"]).toMatchObject({ refused: "42501" });
  expect(checks["sharedRole: reads the other space"]).toEqual({ notes: 0 });
  expect(checks["no space chosen"]).toMatchObject({ refused: "42P01" });
  // Roles belong to the whole server, which the other test project may be probing at the same time.
  expect(checks["left behind"]).toMatchObject({ schemas: 0, functions: 0 });
  expect(Object.entries(checks).filter(([name]) => name.startsWith("cleanup")).map(([, answer]) => answer)).toEqual(Array(7).fill("done"));
});

it("returns the answers so far when the connection is lost halfway", async () => {
  let left = 7;
  const lost = { query: async () => (left-- > 0 ? { rows: [{ ok: 1 }] } : Promise.reject(new Error("connection lost"))) } as unknown as pg.Client;
  const checks = await probeSpaces(lost);
  expect(checks["ownRole: writes and reads its space"]).toEqual({ ok: 1 });
  expect(checks["sharedRole: creates a schema"]).toEqual({ refused: null, message: "connection lost" });
  expect(checks["rollback failed"]).toBe("connection lost");
});

it("runs only for who has the key", async () => {
  const request = (key?: string) => new Request(`https://rulark.test${SPACE_PROBE_PATH}`, { headers: key ? { "x-probe-key": key } : {} });
  const sha256OfAbc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
  expect(await mayProbe(request("abc"), sha256OfAbc)).toBe(true);
  expect(await mayProbe(request("abd"), sha256OfAbc)).toBe(false);
  expect(await mayProbe(request(), sha256OfAbc)).toBe(false);
});
