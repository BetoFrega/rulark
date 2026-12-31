import { env } from "cloudflare:workers";
import { applyD1Migrations } from "cloudflare:test";
import { expect, test } from "vitest";
import local from "../../src/entry/local-worker";
import type { SpaceEnv } from "../../src/space-object";
import { connect } from "../mcp-client";

const bindings = env as unknown as SpaceEnv & { MIGRATIONS: Parameters<typeof applyD1Migrations>[1] };
const origin = "http://127.0.0.1:8787";
const answer = (request: Request) => local.fetch(request, bindings);

test("one person uses Rulark on their machine without signing in, on the web and through an agent (RULARK-302 v1)", async () => {
  await applyD1Migrations(bindings.DB, bindings.MIGRATIONS);
  const registered = await answer(new Request(`${origin}/products`, { method: "POST", redirect: "manual", headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: "name=Shop&prefix=SHOP" }));
  expect(registered.headers.get("location")).toContain("/settings/products/SHOP");
  const agent = await connect(answer, `${origin}/mcp`);
  expect((await agent.callTool({ name: "create_rule", arguments: { product: "SHOP", area: "Checkout", sentence: "Refunds take 5 days." } })).structuredContent).toMatchObject({ id: "SHOP-001" });
  expect(await (await answer(new Request(`${origin}/rules/SHOP-001`))).text()).toContain("Refunds take 5 days.");
});

test("refuses a request addressed to another host, before it reads anything (RULARK-303 v1)", async () => {
  const nothing = {} as SpaceEnv;
  for (const host of ["rebind.example:8787", "rulark-local.someone.workers.dev"]) expect((await local.fetch(new Request(`http://${host}/`), nothing)).status).toBe(403);
});
