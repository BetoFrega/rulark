import { describe, expect, it } from "vitest";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { start } from "../src/entry/node";
import { databaseUrl } from "#test-env";
import { withTestDb } from "./db";

describe("node entry (fitness function)", () => {
  it("listens on localhost only", async () => {
    const { server, stop } = start({ databaseUrl: databaseUrl(), port: 0 });
    await new Promise((resolve) => server.once("listening", resolve));
    expect((server.address() as AddressInfo).address).toBe("127.0.0.1");
    await stop();
  });

  it("refuses requests addressed to another host name (DNS rebinding)", async () => {
    // Another test can leave encrypted text, which this entry refuses.
    await (await withTestDb()).close();
    const { server, stop } = start({ databaseUrl: databaseUrl(), port: 0 });
    await new Promise((resolve) => server.once("listening", resolve));
    const { port } = server.address() as AddressInfo;
    const get = (host: string) => new Promise<number>((resolve, reject) =>
      request({ host: "127.0.0.1", port, path: "/", headers: { host } }, (res) => { res.resume(); resolve(res.statusCode!); }).on("error", reject).end());

    expect(await get(`rebind.example:${port}`)).toBe(403);
    expect(await get(`localhost:${port}`)).toBe(200);
    await stop();
  });
});
