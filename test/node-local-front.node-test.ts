import { once } from "node:events";
import { createServer, type IncomingHttpHeaders, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, expect, test } from "vitest";
import { localFront } from "../src/entry/node-local-front";
import { FRONT_HEADER } from "../src/entry/local-host";

// What Wrangler, behind the front, received.
let received: { url?: string; headers: IncomingHttpHeaders }[] = [];
const behind = createServer((incoming, answer) => {
  if (incoming.url === "/cut") return void answer.writeHead(200).write("half", () => answer.destroy());
  received.push(incoming);
  incoming.pipe(answer.writeHead(201, [["set-cookie", "a=1"], ["set-cookie", "b=2"]].flat()));
});
let ready = true;
const front: Server = localFront(() => (ready ? (behind.address() as AddressInfo).port : undefined), "token");

beforeAll(async () => {
  for (const server of [behind, front]) await once(server.listen(0, "127.0.0.1"), "listening");
});
afterAll(() => void [behind, front].map((server) => server.close()));

// fetch does not let a caller choose the Host.
async function send(headers: Record<string, string>, { path = "/mcp", body = "" } = {}) {
  received = [];
  const sent = request({ host: "127.0.0.1", port: (front.address() as AddressInfo).port, path, method: "POST", headers });
  sent.end(body);
  const [answer] = await once(sent, "response");
  return { status: answer.statusCode, cookies: answer.headers["set-cookie"], text: (await answer.toArray()).join("") };
}

test("passes on a request addressed to this machine, signed, and returns the answer", async () => {
  expect(await send({ host: "localhost:8787" }, { body: "hello" })).toEqual({ status: 201, cookies: ["a=1", "b=2"], text: "hello" });
  expect(received).toMatchObject([{ url: "/mcp", headers: { host: "localhost:8787", [FRONT_HEADER]: "token" } }]);
});

test("refuses a request addressed to another host, also when a header tells Wrangler another address (RULARK-303 v1)", async () => {
  expect((await send({ host: "rebind.example:8787", "mf-original-url": "http://localhost:8787/" })).status).toBe(403);
  for (const path of ["/cdn-cgi/local/scheduled", "/x/../cdn-cgi/local/scheduled", "http://127.0.0.1/cdn-cgi/local/scheduled"])
    expect((await send({ host: "127.0.0.1" }, { path })).status).toBe(404);
  expect(received).toEqual([]);
  await send({ host: "127.0.0.1:8787", "mf-original-url": "http://rebind.example/" });
  expect(received[0]!.headers).not.toHaveProperty("mf-original-url");
});

test("answers while Wrangler is starting, and ends an answer that Wrangler cuts", async () => {
  ready = false;
  expect((await send({ host: "127.0.0.1" })).status).toBe(502);
  ready = true;
  await expect(send({ host: "127.0.0.1" }, { path: "/cut" })).rejects.toThrow("aborted");
});
