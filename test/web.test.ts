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

// The fields of a Rule's Approve form in the list, as a browser would send them.
async function listForm(id: string): Promise<Record<string, string>> {
  const list = await (await request("/")).text();
  const form = new RegExp(`action="/rules/${id}/approve">(.*?)</form>`).exec(list)![1]!;
  return Object.fromEntries([...form.matchAll(/name="([^"]*)" value="([^"]*)"/g)].map(([, name, value]) => [name!, unescapeHtml(value!)]));
}

function postListForm(id: string, fields: Record<string, string>) {
  return request(`/rules/${id}/approve`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", origin },
    body: new URLSearchParams(fields).toString(),
  });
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
    expect(list).toContain(`<a href="/rules/${id}">${id}</a>`);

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
    expect(after).not.toContain(`Approve ${id}`);
  });

  it("shows the pending change as a diff, then the history with the Delta once approved", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { area: "Rules", sentence: "Old wording.", examples: ["Kept.", "Dropped."], reason: "Why." })).id as string;
    await approve(id);
    await callTool(agent, "change_rule", { id, changeReason: "Because.", sentence: "New wording.", examples: ["Kept.", "Added."] });

    const page = await (await request(`/rules/${id}`)).text();
    expect(page).toContain('<h2 id="pending">Pending change (v2)</h2>');
    expect(page).toContain("<del><span>Removed: </span>Old wording.</del>");
    expect(page).toContain("<ins><span>Added: </span>New wording.</ins>");
    expect(page).toContain("<del><span>Removed: </span>Dropped.</del>");
    expect(page).toContain("<ins><span>Added: </span>Added.</ins>");
    expect(page).toContain("Reason: unchanged.</p><ul><li>Why.</li></ul>");
    expect(page).toContain("<ul><li><del><span>Removed: </span>Dropped.</del></li><li>Kept.</li><li><ins><span>Added: </span>Added.</ins></li></ul>");
    expect(page).toContain(`Approve ${id} v2</button>`);
    expect(page).toContain('<h3 id="v1">v1</h3>');

    await approve(id);
    const history = await (await request(`/rules/${id}?result=approved`)).text();
    expect(history).toContain(`${id} v2 is approved.`);
    expect(history.indexOf('<h3 id="v2">v2</h3>')).toBeLessThan(history.indexOf('<h3 id="v1">v1</h3>'));
    expect(history).toContain("<h4>Changes from v1</h4>");
    expect(await callTool(agent, "get_rule", { id })).toMatchObject({ status: "approved", approved: { number: 2, sentence: "New wording." } });
  });

  it("shows the full text in the list and approves there, with the outcome above the next Rule waiting", async () => {
    const agent = await mcp();
    const create = async (area: string, sentence: string) =>
      (await callTool(agent, "create_rule", { area, sentence, examples: [`Example of ${sentence}`], reason: `Reason of ${sentence}` })).id as string;
    const second = await create("B area", "Second.");
    const first = await create("A area", "First.");
    const third = await create("B area", "Third.");

    const list = await (await request("/")).text();
    expect(list).toContain("Waiting for approval (3)");
    expect(list).toContain("Approved (0)");
    for (const text of ["First.", "Example of First.", "Reason of First.", "Example of Third."]) expect(list).toContain(text);
    expect(list.indexOf("Area: A area")).toBeLessThan(list.indexOf("Area: B area"));

    const approved = await postListForm(second, await listForm(second));
    expect(approved.headers.get("location")).toBe(`/?result=approved&rule=${second}`);
    const after = await (await request(approved.headers.get("location")!)).text();
    expect(after).toMatch(new RegExp(`role="status"[^>]*>${second} v1 is approved[^<]*</div><article class="card" aria-labelledby="${third}">`));
    expect(after).toContain("Waiting for approval (2)");
    expect(after).toMatch(new RegExp(`<summary><strong class="id">${second}</strong> Second.</summary>`));

    // With none after it, the outcome goes above the first Rule still waiting.
    const last = await postListForm(third, await listForm(third));
    expect(await (await request(last.headers.get("location")!)).text()).toMatch(
      new RegExp(`${third} v1 is approved[^<]*</div><article class="card" aria-labelledby="${first}">`),
    );
    await postListForm(first, await listForm(first));
    const none = await (await request(`/?result=approved&rule=${first}`)).text();
    expect(none).toContain(`${first} v1 is approved.`);
    expect(none).toContain("No Rule is waiting for approval.");
  });

  it("shows in the list what a pending change would change, and refuses a version replaced meanwhile", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { area: "Rules", sentence: "Old wording.", reason: "Why." })).id as string;
    await approve(id);
    await callTool(agent, "change_rule", { id, changeReason: "Because.", sentence: "New wording." });
    const list = await (await request("/")).text();
    expect(list).toContain("change to the approved v1");
    expect(list).toContain("<del><span>Removed: </span>Old wording.</del>");
    expect(list).toContain("<ins><span>Added: </span>New wording.</ins>");
    expect(list).toContain("Approved (0)");

    const form = await listForm(id);
    await callTool(agent, "change_rule", { id, changeReason: "Because.", sentence: "Replaced after." });
    const stale = await postListForm(id, form);
    expect(stale.headers.get("location")).toBe(`/?result=pending-changed&rule=${id}`);
    const page = await (await request(stale.headers.get("location")!)).text();
    expect(page).toMatch(new RegExp(`role="status"[^>]*>Nothing was approved[^<]*</div><article class="card" aria-labelledby="${id}">`));
    expect(await callTool(agent, "get_rule", { id })).toMatchObject({ status: "pending", approved: { sentence: "Old wording." } });
  });

  it("shows a withdrawn change in the history, compared with the approved version it would have replaced", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { area: "Rules", sentence: "Kept wording." })).id as string;
    await approve(id);
    await callTool(agent, "change_rule", { id, changeReason: "Because.", sentence: "Unwanted wording." });
    await callTool(agent, "withdraw_pending_change", { id, reason: "Not wanted." });

    const page = await (await request(`/rules/${id}`)).text();
    expect(page).toContain("No pending version.");
    expect(page).toContain('<h3 id="v2">v2 (withdrawn)</h3>');
    expect(page).toMatch(/Withdrawn by local user on <time datetime="[^"]+">[^<]+ UTC<\/time>; it never took effect\. Reason: Not wanted\./);
    expect(page).toContain("<h4>Changes from v1</h4>");
    expect(page).toContain("<ins><span>Added: </span>Unwanted wording.</ins>");
  });

  it("changes nothing and says so when the Rule has no pending version", async () => {
    const id = (await callTool(await mcp(), "create_rule", { area: "Rules", sentence: "Once." })).id as string;
    await approve(id);

    const again = await approve(id.toLowerCase());
    expect(again.headers.get("location")).toBe(`/rules/${id}?result=nothing-to-approve`);
    expect(await (await request(`/rules/${id}?result=nothing-to-approve`)).text()).toContain(`${id} v1 is already approved, so there was nothing left to approve.`);
  });

  it("shows the new order of examples when additions and removals do not explain it", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { area: "Rules", sentence: "S.", examples: ["a <b>", "b"] })).id as string;
    await approve(id);

    await callTool(agent, "change_rule", { id, changeReason: "Because.", examples: ["a <b>", "b", "a <b>"] });
    let page = await (await request(`/rules/${id}`)).text();
    expect(page).toContain("<ins><span>Added: </span>a &lt;b&gt;</ins>");
    expect(page).not.toContain("New order:");

    await callTool(agent, "change_rule", { id, changeReason: "Because.", examples: ["b", "a <b>", "c"] });
    page = await (await request(`/rules/${id}`)).text();
    expect(page).toContain("<ins><span>Added: </span>c</ins>");
    await callTool(agent, "change_rule", { id, changeReason: "Because.", examples: ["a <b>", "between", "b"] });
    expect(await (await request(`/rules/${id}`)).text()).toContain("<ul><li>a &lt;b&gt;</li><li><ins><span>Added: </span>between</ins></li><li>b</li></ul>");

    await callTool(agent, "change_rule", { id, changeReason: "Because.", examples: ["b", "a <b>", "c"] });
    expect(page).toContain("New order:<ol><li>b</li><li>a &lt;b&gt;</li><li>c</li></ol>");

    expect((await approve(id)).headers.get("location")).toBe(`/rules/${id}?result=approved`);
  });

  it("refuses to approve a pending change replaced after the page was opened", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { area: "Rules", sentence: "Seen by the PO." })).id as string;
    const page = await (await request(`/rules/${id}`)).text();
    await callTool(agent, "change_rule", { id, changeReason: "Because.", sentence: "Replaced after." });

    const reviewed = unescapeHtml(/name="reviewed" value="([^"]*)"/.exec(page)![1]!);
    const stale = await postApprove(id, reviewed);
    expect(stale.headers.get("location")).toBe(`/rules/${id}?result=pending-changed`);
    expect(await callTool(agent, "get_rule", { id })).toMatchObject({ status: "pending", pending: { sentence: "Replaced after." } });
    expect(await (await request(`/rules/${id}?result=pending-changed`)).text()).toContain(`Nothing was approved or withdrawn, because Rulark could not confirm that the pending change to ${id} is the one you reviewed.`);

    expect((await postApprove(id, "not json")).headers.get("location")).toBe(`/rules/${id}?result=pending-changed`);
  });

  // Submits the form that opens under an action of the list or the Rule page, with text typed in. meanwhile runs between
  // opening the page and submitting.
  async function act(path: string, id: string, action: string, text: string, meanwhile = async (): Promise<unknown> => undefined) {
    const page = await (await request(path)).text();
    const form = new RegExp(`action="/rules/${id}/${action}">(.*?)</form>`).exec(page);
    if (!form) throw new Error(`no ${action} form for ${id} on ${path}`);
    const hidden = Object.fromEntries([...form[1]!.matchAll(/type="hidden" name="([^"]*)" value="([^"]*)"/g)].map(([, name, value]) => [name!, unescapeHtml(value!)]));
    await meanwhile();
    const response = await request(`/rules/${id}/${action}`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams({ ...hidden, text }).toString(),
    });
    return { response, page: await (response.status === 303 ? await request(response.headers.get("location")!) : response).text() };
  }

  it.each(["/", "rule page"])("asks, answers and withdraws from %s, and shows each with its login", async (where) => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { area: "Rules", sentence: "Kept wording." })).id as string;
    const path = where === "/" ? "/" : `/rules/${id}`;
    await approve(id);

    const asked = await act(path, id, "question", "What about gift cards?");
    expect(asked.response.headers.get("location")).toBe(where === "/" ? `/?result=question&rule=${id}` : `/rules/${id}?result=question`);
    expect(asked.page).toMatch(new RegExp(`role="status"[^>]*>Your question is on ${id}`));
    expect(asked.page).toContain("Open question on v1:</strong> What about gift cards?");
    const answered = await act(path, id, "answer", "They are not refunded");
    expect(answered.page).toContain("Answered question on v1:</strong> What about gift cards?");
    expect(answered.page).toContain("They are not refunded (by local user on");

    await callTool(agent, "change_rule", { id, sentence: "Unwanted wording.", changeReason: "An idea" });
    expect(await (await request(path)).text()).toContain("<strong>Reason for the change:</strong> An idea");
    const stale = await act(path, id, "withdraw", "Not this quarter", () => callTool(agent, "change_rule", { id, sentence: "Another wording.", changeReason: "An idea" }));
    expect(stale.page).toMatch(/role="status"[^>]*>Nothing was approved or withdrawn/);
    expect((await act(path, id, "withdraw", "Not this quarter")).page).toContain(`The pending change to ${id} is withdrawn. v1 stays in effect.`);
    expect(await (await request(`/rules/${id}`)).text()).toContain("it never took effect. Reason: Not this quarter");
  });

  it("moves a draft to the icebox, back, and to the archive from the list, with the reason and login", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { area: "Rules", sentence: "Gift cards expire." })).id as string;
    const waiting = (await callTool(agent, "create_rule", { area: "Rules", sentence: "Waiting." })).id as string;

    const iced = await act("/", id, "put_in_icebox", "Not a priority");
    expect(iced.page).toMatch(new RegExp(`role="status"[^>]*>${id} is in the icebox[^<]*</div><article class="card" aria-labelledby="${waiting}">`));
    expect(iced.page).toContain("Icebox (1)");
    expect(iced.page).toMatch(/Gift cards expire\. \(Put in the icebox by local user on <time[^>]*>[^<]*<\/time>: Not a priority\)/);
    expect(iced.page).not.toContain(`Approve ${id}`);

    const back = await act("/", id, "take_out_of_icebox", "Planning it");
    expect(back.page).toMatch(new RegExp(`role="status"[^>]*>${id} is waiting for approval again[^<]*</div><article class="card" aria-labelledby="${id}">`));
    expect((await act("/", id, "archive", "Not wanted")).page).toContain("Archived (1)");
    const { page } = await act(`/rules/${id}`, id, "unarchive", "Wanted");
    for (const move of ["Put in the icebox", "Archived", "Brought back"]) expect(page).toContain(`<li>${move} by local user on`);
  });

  it("says nothing changed, and why, when the Rule refuses the action", async () => {
    const id = (await callTool(await mcp(), "create_rule", { area: "Rules", sentence: "Draft." })).id as string;
    const blank = await act("/", id, "archive", "  ");
    expect(blank.response.status).toBe(422);
    expect(blank.page).toContain("reason must not be blank");
    expect(blank.page).toContain(`<a href="/rules/${id}">Go to ${id}</a>`);

    const form = await listForm(id);
    await act("/", id, "archive", "Not wanted");
    const stale = await postListForm(id, form);
    expect(stale.status).toBe(422);
    expect(await stale.text()).toContain(`${id} is archived. Unarchive it first.`);
  });

  it("shows who took and released a Delta, and never the status Ticketed (RULE-006, RULE-008, RULE-011)", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { area: "Rules", sentence: "Refunds." })).id as string;
    await approve(id);
    expect(await (await request("/")).text()).toContain("Nobody took the Delta up to v1.");

    await callTool(agent, "take_delta", { id, version: 1 });
    const list = await (await request("/")).text();
    expect(list).toMatch(/local user took the Delta up to v1 on <time/);
    expect(list).toContain("Approved (1)");
    expect(list).not.toContain("Ticketed");
    await callTool(agent, "change_rule", { id, sentence: "Faster refunds.", changeReason: "Asked" });
    expect(await (await request("/")).text()).toMatch(/local user took the Delta up to v1 on <time/);

    await callTool(agent, "release_delta", { id, version: 1, reason: "Not starting this week" });
    const page = await (await request(`/rules/${id}`)).text();
    expect(page).toContain("<li>Nobody took the Delta up to v1.</li>");
    expect(page).toMatch(/local user took the Delta up to v1 on <time[^>]*>[^<]*<\/time>\. local user released it on <time[^>]*>[^<]*<\/time>: Not starting this week/);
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
