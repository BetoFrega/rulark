import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Client } from "@modelcontextprotocol/client";
import pg from "pg";
import { createApp } from "../src/app";
import { createDb, type Db } from "../src/db/client";
import type { Log } from "../src/log";
import { clientConfig } from "#test-env";
import { withTestDb } from "./db";
import { connectMcp, failOnLog } from "./mcp-client";

let db: Db;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await withTestDb());
});
afterEach(async () => {
  await close();
});

const origin = "http://rulark.test";
// Each request goes to a new app instance (ADR 0002, portability fitness function).
function request(path: string, init: RequestInit = {}, app: { db: Db; log: Log } = { db, log: failOnLog }) {
  return createApp(app).fetch(new Request(origin + path, { redirect: "manual", ...init }));
}

// Posts the Approve form as the Rule page renders it, so the reviewed content is what the page showed.
async function approve(id: string, headers: Record<string, string> = { origin }) {
  const page = await (await request(`/rules/${id}`)).text();
  const reviewed = /name="reviewed" value="([^"]*)"/.exec(page)?.[1] ?? "";
  return postApprove(id, unescapeHtml(reviewed), headers);
}

function unescapeHtml(text: string): string {
  return text.replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

function postApprove(id: string, reviewed: string, headers: Record<string, string> = { origin }) {
  return request(`/rules/${id}/approve`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams({ reviewed }).toString(),
  });
}

function mcp(): Promise<Client> {
  return connectMcp({ db, log: failOnLog });
}

async function callTool(client: Client, name: string, args: Record<string, unknown>) {
  return (await client.callTool({ name, arguments: args })).structuredContent as Record<string, unknown>;
}

describe("web app", () => {
  it("approves a Rule created through MCP, and MCP then reads the approved version", async () => {
    const agent = await mcp();
    const created = await callTool(agent, "create_rule", {
      area: "Rules",
      sentence: "Only a person approves a Rule.",
      examples: ["Given a pending Rule, when the agent lists MCP tools, then none approves."],
      reason: "Approval is the PO's decision.",
    });
    const id = created.id as string;

    const list = await (await request("/")).text();
    expect(list).toContain('<h2 id="area-0">Rules</h2>');
    expect(list).toMatch(new RegExp(`<a href="/rules/${id}">${id}</a></td><td>Only a person approves a Rule.</td><td class="status">Pending</td>`));

    // The url MCP gives agents opens this Rule's page.
    const page = await (await createApp({ db, log: failOnLog }).fetch(new Request(created.url as string))).text();
    expect(page).toContain("<p>Only a person approves a Rule.</p>");
    expect(page).toContain("<li>Given a pending Rule, when the agent lists MCP tools, then none approves.</li>");
    expect(page).toContain("<p>Approval is the PO&#39;s decision.</p>");
    expect(page).toContain(`Approve ${id} v1</button>`);
    expect(await (await request(`/rules/${id}?result=approved`)).text()).not.toContain('role="status"');

    const approved = await approve(id);
    expect(approved.status).toBe(303);
    expect(approved.headers.get("location")).toBe(`/rules/${id}?result=approved`);

    expect(await callTool(agent, "get_rule", { id })).toMatchObject({
      status: "approved",
      pending: null,
      approved: { number: 1, sentence: "Only a person approves a Rule.", approvedBy: "local user", approvedAt: expect.any(String) },
    });
    const after = await (await request(`/rules/${id}?result=approved`)).text();
    expect(after).toContain(`role="status"`);
    expect(after).toContain(`${id} v1 is approved.`);
    expect(after).not.toContain("<button");
  });

  it("shows the pending change as a diff, then the history with the Delta once approved", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { area: "Rules", sentence: "Old wording.", examples: ["Kept.", "Dropped."], reason: "Why." })).id as string;
    await approve(id);
    await callTool(agent, "change_rule", { id, sentence: "New wording.", examples: ["Kept.", "Added."] });

    const page = await (await request(`/rules/${id}`)).text();
    expect(page).toContain('<h2 id="pending">Pending change (v2)</h2>');
    expect(page).toContain("<del><span>Removed: </span>Old wording.</del>");
    expect(page).toContain("<ins><span>Added: </span>New wording.</ins>");
    expect(page).toContain("<del><span>Removed: </span>Dropped.</del>");
    expect(page).toContain("<ins><span>Added: </span>Added.</ins>");
    expect(page).toContain("Reason: unchanged.");
    expect(page).toContain(`Approve ${id} v2</button>`);
    expect(page).toContain('<h3 id="v1">v1</h3>');

    await approve(id);
    const history = await (await request(`/rules/${id}?result=approved`)).text();
    expect(history).toContain(`${id} v2 is approved.`);
    expect(history.indexOf('<h3 id="v2">v2</h3>')).toBeLessThan(history.indexOf('<h3 id="v1">v1</h3>'));
    expect(history).toContain("<h4>Changes from v1</h4>");
    expect(await callTool(agent, "get_rule", { id })).toMatchObject({ status: "approved", approved: { number: 2, sentence: "New wording." } });
  });

  it("shows a withdrawn change in the history, compared with the approved version it would have replaced", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { area: "Rules", sentence: "Kept wording." })).id as string;
    await approve(id);
    await callTool(agent, "change_rule", { id, sentence: "Unwanted wording." });
    await callTool(agent, "withdraw_pending_change", { id });

    const page = await (await request(`/rules/${id}`)).text();
    expect(page).toContain("No pending version.");
    expect(page).toContain('<h3 id="v2">v2 (withdrawn)</h3>');
    expect(page).toMatch(/Withdrawn on <time datetime="[^"]+">[^<]+ UTC<\/time>; it never took effect\./);
    expect(page).toContain("<h4>Changes from v1</h4>");
    expect(page).toContain("<ins><span>Added: </span>Unwanted wording.</ins>");
  });

  it("changes nothing and says so when the Rule has no pending version", async () => {
    const id = (await callTool(await mcp(), "create_rule", { area: "Rules", sentence: "Once." })).id as string;
    await approve(id);

    const again = await approve(id.toLowerCase());
    expect(again.headers.get("location")).toBe(`/rules/${id}?result=nothing-to-approve`);
    expect(await (await request(`/rules/${id}?result=nothing-to-approve`)).text()).toContain(`${id} has no pending version, so nothing changed.`);
  });

  it("shows the new order of examples when additions and removals do not explain it", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { area: "Rules", sentence: "S.", examples: ["a <b>", "b"] })).id as string;
    await approve(id);

    await callTool(agent, "change_rule", { id, examples: ["a <b>", "b", "a <b>"] });
    let page = await (await request(`/rules/${id}`)).text();
    expect(page).toContain("<ins><span>Added: </span>a &lt;b&gt;</ins>");
    expect(page).not.toContain("New order:");

    await callTool(agent, "change_rule", { id, examples: ["b", "a <b>", "c"] });
    page = await (await request(`/rules/${id}`)).text();
    expect(page).toContain("<ins><span>Added: </span>c</ins>");
    expect(page).toContain("New order:<ol><li>b</li><li>a &lt;b&gt;</li><li>c</li></ol>");

    expect((await approve(id)).headers.get("location")).toBe(`/rules/${id}?result=approved`);
  });

  it("refuses to approve a pending change replaced after the page was opened", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { area: "Rules", sentence: "Seen by the PO." })).id as string;
    const page = await (await request(`/rules/${id}`)).text();
    await callTool(agent, "change_rule", { id, sentence: "Replaced after." });

    const reviewed = unescapeHtml(/name="reviewed" value="([^"]*)"/.exec(page)![1]!);
    const stale = await postApprove(id, reviewed);
    expect(stale.headers.get("location")).toBe(`/rules/${id}?result=pending-changed`);
    expect(await callTool(agent, "get_rule", { id })).toMatchObject({ status: "pending", pending: { sentence: "Replaced after." } });
    expect(await (await request(`/rules/${id}?result=pending-changed`)).text()).toContain(`Nothing was approved, because Rulark could not confirm that the pending change to ${id} is the one you reviewed.`);

    expect((await postApprove(id, "not json")).headers.get("location")).toBe(`/rules/${id}?result=pending-changed`);
  });

  it("refuses an Approve submitted from another site", async () => {
    const id = (await callTool(await mcp(), "create_rule", { area: "Rules", sentence: "Pending." })).id as string;

    const crossSite = await approve(id, { origin: "https://evil.example" });
    expect(crossSite.status).toBe(403);
    expect(await callTool(await mcp(), "get_rule", { id })).toMatchObject({ status: "pending" });
  });

  it("answers an unknown or malformed Rule id, or an unknown page, with a not-found page", async () => {
    for (const id of ["RULE-999", "nope"]) {
      expect((await request(`/rules/${id}`)).status).toBe(404);
      expect((await approve(id)).status).toBe(404);
    }
    const unknown = await request("/nope");
    expect(unknown.status).toBe(404);
    expect(await unknown.text()).toContain("Rulark has no page at /nope.");
  });

  it("logs an unexpected fault once and shows an error page (OBSERVABILITY.md §3)", async () => {
    const closed = new pg.Client(clientConfig());
    await closed.connect();
    await closed.end();
    const logs: { event: string; fields: Record<string, unknown> }[] = [];

    const response = await request("/rules/RULE-001", {}, { db: createDb(closed), log: (event, fields) => logs.push({ event, fields }) });

    expect(response.status).toBe(500);
    expect(await response.text()).toContain("Something went wrong");
    expect(logs).toEqual([
      { event: "web.request_failed", fields: { method: "GET", path: "/rules/RULE-001", ruleId: "RULE-001", error: expect.objectContaining({ stack: expect.any(String) }) } },
    ]);
  });
});
