import { env } from "cloudflare:workers";
import { applyD1Migrations } from "cloudflare:test";
import { beforeAll, expect, test } from "vitest";
import { replaceLink } from "../../src/core/local-link";
import { FRONT_HEADER } from "../../src/entry/local-host";
import local, { type LocalEnv } from "../../src/entry/local-worker";
import { allow, Browser, startAuthorization, TestOAuthClient } from "../sign-in-client";

const bindings = env as unknown as LocalEnv & { MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
const origin = "http://localhost:8787";
const FRONT_TOKEN = "front";
// As src/entry/node-local-front.ts passes a request on.
const newBrowser = () =>
  new Browser(async (request) => {
    const signed = new Request(request);
    signed.headers.set(FRONT_HEADER, FRONT_TOKEN);
    return local.fetch(signed, { ...bindings, FRONT_TOKEN });
  }, origin);
const form = (fields: Record<string, string>) => ({ method: "POST", headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(fields).toString() });

beforeAll(() => applyD1Migrations(bindings.DB, bindings.MIGRATIONS));

// What npm run local does each time it starts.
async function start(token: string): Promise<string> {
  await bindings.DB.batch((await replaceLink(token)).map((sql) => bindings.DB.prepare(sql)));
  return `/sign-in/link?token=${token}`;
}

test("serves the fonts that the sign-in page names", async () => {
  const browser = newBrowser();
  const font = /\/fonts\/[^)"]+\.woff2/.exec(await (await browser.open("/sign-in")).text())![0];
  expect((await browser.open(font)).headers.get("content-type")).toBe("font/woff2");
});

test("the link of the terminal signs the person in, and they authorize their agent (RULARK-302 v2)", async () => {
  const browser = newBrowser();
  expect(await (await startAuthorization(browser, new TestOAuthClient())).page.text()).toContain("Then connect your agent again");
  const link = await start("first");
  expect(await (await browser.open("/")).text()).toContain("Open the link that the terminal showed");
  const first = await (await browser.open(link)).text();
  expect(first).toContain('href="/spaces/new"');
  expect(first).not.toContain("GitHub");
  await browser.open("/spaces", form({ name: "Acme" }));
  await browser.open("/products", form({ name: "Shop", prefix: "SHOP" }));
  const provider = new TestOAuthClient();
  const { page, transport } = await startAuthorization(browser, provider);
  const agent = await allow(browser, page, provider, transport);
  expect((await agent.callTool({ name: "create_rule", arguments: { product: "SHOP", area: "Checkout", sentence: "Refunds take 5 days." } })).structuredContent).toMatchObject({ id: "SHOP-001" });

  // The next start signs in the same person.
  const later = newBrowser();
  await later.open(await start("second"));
  expect(await (await later.open("/rules/SHOP-001")).text()).toContain("Refunds take 5 days.");
});

test("a link works once, and not after the next start (RULARK-305 v1)", async () => {
  const old = await start("old");
  const used = await start("used");
  await newBrowser().open(used);
  for (const link of [old, used, "/sign-in/link"]) {
    const browser = newBrowser();
    const page = await browser.open(link);
    expect({ status: page.status, body: await page.text(), cookies: browser.cookies.size }).toEqual({ status: 403, body: expect.stringContaining("start it again for a new one"), cookies: 0 });
  }
});

test("refuses a request that did not come through its front, before it reads anything (RULARK-303 v1)", async () => {
  const request = () => new Request(`${origin}/`, { headers: { [FRONT_HEADER]: "" } });
  for (const env of [{}, { FRONT_TOKEN: "" }, { FRONT_TOKEN }]) expect((await local.fetch(request(), env as LocalEnv)).status).toBe(403);
});

test("the daily run erases expired sessions (RULARK-222 v1)", async () => {
  await newBrowser().open(await start("daily"));
  await bindings.DB.prepare("update sessions set expires_at = 1").run();
  await local.scheduled({}, bindings);
  expect(await bindings.DB.prepare("select count(*) as left from sessions").first()).toEqual({ left: 0 });
});
