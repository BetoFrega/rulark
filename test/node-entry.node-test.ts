import { describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import { start } from "../src/entry/node";
import { databaseUrl } from "#test-env";

describe("node entry (fitness function)", () => {
  it("listens on localhost only", async () => {
    const { server, stop } = start({ databaseUrl: databaseUrl(), port: 0 });
    await new Promise((resolve) => server.once("listening", resolve));
    expect((server.address() as AddressInfo).address).toBe("127.0.0.1");
    await stop();
  });
});
