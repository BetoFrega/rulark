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
  return postApprove(id, reviewedOn(await (await request(`/rules/${id}`)).text()), headers);
}

function reviewedOn(page: string): string {
  return unescapeHtml(/name="reviewed" value="([^"]*)"/.exec(page)?.[1] ?? "");
}

// How each action came, which the tests of RULARK-102 and RULARK-104 read and the others leave out.
const via = / ?<span class="via [^"]*">.*?<\/span>/g;

// The page as a person reads it: the text of its main part, without the marks and what only a screen reader gets.
function visibleText(html: string, { origins = false } = {}): string {
  const main = html.slice(html.indexOf("<main"), html.indexOf("</main>"));
  return unescapeHtml((origins ? main : main.replace(via, "")).replace(/<span class="hidden-text">.*?<\/span>/g, "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
}

// The list of Rules and the open Rule, apart.
function parts(html: string): { list: string; rule: string } {
  // The list comes first in the page, except at the app's own address.
  const nav = /<nav id="index"[^]*?<\/nav>/.exec(html)?.[0] ?? "";
  const pane = html.slice(html.indexOf('<section id="rule"')).replace(nav, "");
  return { list: visibleText(`<main>${nav}</main>`), rule: visibleText(`<main>${pane}</main>`) };
}

async function read(path: string) {
  const html = await (await request(path)).text();
  return { html, ...parts(html) };
}

function unescapeHtml(text: string): string {
  return text.replaceAll("&quot;", '"').replaceAll("&#39;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

function postForm(id: string, action: string, fields: Record<string, string>, headers: Record<string, string> = { origin }) {
  return request(`/rules/${id}/${action}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(fields).toString(),
  });
}

function postApprove(id: string, reviewed: string, headers?: Record<string, string>) {
  return postForm(id, "approve", { reviewed }, headers);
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
      product: "SHOP",
      area: "Rules",
      sentence: "Only a person approves a Rule.",
      examples: ["Given a pending Rule, when the agent lists MCP tools, then none approves."],
      reason: "Approval is the PO's decision.",
    });
    const id = created.id as string;

    const home = await read("/");
    expect(home.html).toContain(`href="/rules/${id}"`);
    expect(home.list).toContain(`${id} New Only a person approves a Rule.`);

    // The url MCP gives agents opens this Rule's page.
    const page = await (await createApp({ db, log: failOnLog }).fetch(new Request(created.url as string))).text();
    expect(page).toContain(`<title>${id}: Only a person approves a Rule. · Rulark</title>`);
    for (const text of ["v1 waits for approval", "Given a pending Rule, when the agent lists MCP tools, then none approves.", "Approval is the PO's decision.", `Approve ${id} v1`]) {
      expect(parts(page).rule).toContain(text);
    }
    expect((await read(`/rules/${id}?result=approved`)).html).not.toContain('role="status"');

    const approved = await approve(id);
    expect(approved.status).toBe(303);
    expect(approved.headers.get("location")).toBe(`/rules/${id}?result=approved`);

    expect(await callTool(agent, "get_rule", { id })).toMatchObject({
      status: "approved",
      pending: null,
      approved: { number: 1, sentence: "Only a person approves a Rule.", approvedBy: "local user", approvedAt: expect.any(String) },
    });
    const after = await read(`/rules/${id}?result=approved`);
    expect(after.html).toContain('role="status"');
    expect(after.rule).toContain(`${id} v1 is approved.`);
    expect(after.rule).toContain("v1 in effect approved by local user on");
    expect(after.rule).not.toContain(`Approve ${id}`);
  });

  it("marks only the words a pending change alters, then keeps the change in the history once approved", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { product: "SHOP", area: "Rules", sentence: "Refunds take five days.", examples: ["Kept.", "Dropped."], reason: "Why." })).id as string;
    await approve(id);
    await callTool(agent, "change_rule", { id, changeReason: "Because.", sentence: "Refunds take two days.", examples: ["Kept.", "Added."], reason: "Something else entirely." });
    const removed = (text: string) => `<del><span class="hidden-text">Removed: </span>${text}</del>`;
    const added = (text: string) => `<ins><span class="hidden-text">Added: </span>${text}</ins>`;
    const sentence = `Refunds take ${removed("five")} ${added("two")} days.`;
    const examples = `<li>${removed("Dropped.")}</li><li>Kept.</li><li>${added("Added.")}</li>`;

    const { html, rule } = await read(`/rules/${id}`);
    for (const change of [sentence, examples, `${removed("Why.")} ${added("Something else entirely.")}`]) expect(html).toContain(change);
    expect(rule).toContain("v2 waits for approval since");
    expect(rule).toContain("v1 stays in effect until then");
    expect(rule).toContain("Why this change: Because.");
    expect(rule).toContain("v1 Approved by local user on");
    expect(rule).toContain(`Approve ${id} v2`);

    await approve(id);
    const after = await read(`/rules/${id}?result=approved`);
    expect(after.rule).toContain(`${id} v2 is approved.`);
    expect(after.rule.indexOf("v2 Approved by")).toBeLessThan(after.rule.indexOf("v1 Approved by"));
    expect(after.rule).toContain("What it changed in v1:");
    expect(after.html).toContain(sentence);
    expect(after.html).toContain(examples);
    expect(await callTool(agent, "get_rule", { id })).toMatchObject({ status: "approved", approved: { number: 2, sentence: "Refunds take two days." } });
  });

  it("lists every Rule beside the open one, and opens the next Rule waiting after an approval", async () => {
    const agent = await mcp();
    const create = async (area: string, sentence: string) => (await callTool(agent, "create_rule", { product: "SHOP", area, sentence })).id as string;
    const second = await create("B area", "Second.");
    const first = await create("A area", "First.");
    const third = await create("B area", "Third.");

    const home = await read(`/rules/${first}`);
    expect(home.list).toContain("Waiting for approval 3");
    expect(home.list).toMatch(/A area .* First\. .*B area .* Second\. .* Third\./);
    expect(home.rule).toContain(`Approve ${first} v1`);

    const approved = await approve(second);
    expect(approved.headers.get("location")).toBe(`/rules/${third}?result=approved&about=${second}`);
    const after = await read(approved.headers.get("location")!);
    expect(after.rule).toContain(`${second} v1 is approved.`);
    expect(after.html).toContain(`<a href="/rules/${second}">${second}</a> v1 is approved.`);
    expect(after.rule).toContain(`Approve ${third} v1`);
    expect(after.list).toContain("Waiting for approval 2");
    expect(after.list).toMatch(new RegExp(`In effect 1 B area ${second} Not taken to build`));

    // With none after it, the first Rule still waiting is next.
    expect((await approve(third)).headers.get("location")).toBe(`/rules/${first}?result=approved&about=${third}`);
    expect((await approve(first)).headers.get("location")).toBe(`/rules/${first}?result=approved`);
    expect((await read("/")).list).toContain("No Rule waits for approval.");
  });

  it("stays in the Area of the open Rule while another waits there", async () => {
    const agent = await mcp();
    const create = async (area: string, sentence: string) => (await callTool(agent, "create_rule", { product: "SHOP", area, sentence })).id as string;
    const next = async (path: string) => /<a class="button next" href="([^"]*)"/.exec((await read(path)).html)?.[1];
    const first = await create("Checkout", "First.");
    const other = await create("Returns", "Other.");
    const last = await create("Checkout", "Last.");
    const marked = await create("Checkout", "Marked.");
    await callTool(agent, "set_refinement", { id: marked, marked: true, request: "asked" });

    // Next Rule goes round the Area, the marked Rule included.
    expect(await next(`/rules/${marked}`)).toBe(`/rules/${first}`);
    expect(await next(`/rules/${first}`)).toBe(`/rules/${last}`);
    // The one above in the Area comes before the next Area; the marked one cannot be approved.
    expect((await approve(last)).headers.get("location")).toBe(`/rules/${first}?result=approved&about=${last}`);
    expect((await approve(first)).headers.get("location")).toBe(`/rules/${other}?result=approved&about=${first}`);
    // The only one waiting in its Area leads on.
    expect(await next(`/rules/${other}`)).toBe(`/rules/${marked}`);
    expect((await approve(other)).headers.get("location")).toBe(`/rules/${other}?result=approved`);
  });

  it("goes on to the Area below in the list, not the one of the Rule created next", async () => {
    const agent = await mcp();
    const create = async (area: string, sentence: string) => (await callTool(agent, "create_rule", { product: "SHOP", area, sentence })).id as string;
    const above = await create("Access", "Above.");
    const open = await create("Checkout", "Open.");
    const below = await create("Returns", "Below.");
    expect((await approve(open)).headers.get("location")).toBe(`/rules/${below}?result=approved&about=${open}`);
    expect((await approve(below)).headers.get("location")).toBe(`/rules/${above}?result=approved&about=${below}`);
  });

  it("goes through the Rules waiting without deciding any, back to the first after the last", async () => {
    const agent = await mcp();
    const create = async (sentence: string) => (await callTool(agent, "create_rule", { product: "SHOP", area: "Checkout", sentence })).id as string;
    const next = async (path: string) => /<a class="button next" href="([^"]*)"/.exec((await read(path)).html)?.[1];
    const first = await create("First.");
    expect(await next(`/rules/${first}`)).toBeUndefined();
    const second = await create("Second.");
    const approved = await create("Third.");
    await approve(approved);
    const fourth = await create("Fourth.");

    expect(await next(`/rules/${first}`)).toBe(`/rules/${second}`);
    expect(await next(`/rules/${second}`)).toBe(`/rules/${fourth}`);
    expect(await next(`/rules/${fourth}`)).toBe(`/rules/${first}`);
    expect(await next(`/rules/${approved}`)).toBe(`/rules/${fourth}`);
    expect(await next(`/rules/${first}?q=fourth`)).toBe(`/rules/${fourth}?q=fourth`);
    expect(await next(`/rules/${fourth}?q=fourth`)).toBeUndefined();
  });

  it("finds Rules by id, text or Area, and by open question, and keeps the filter through an action", async () => {
    const agent = await mcp();
    const create = async (area: string, sentence: string, reason: string) => (await callTool(agent, "create_rule", { product: "SHOP", area, sentence, reason })).id as string;
    const refunds = await create("Checkout", "Refunds are free.", "Trust.");
    const cards = await create("Checkout", "Gift cards expire.", "Accounting asked.");
    const login = await create("Access", "Login is required.", "Trust.");
    for (const [q, found] of [["gift", [cards]], ["checkout", [refunds, cards]], [login.toLowerCase(), [login]], ["trust", [login, refunds]]] as const) {
      const { list } = await read(`/?q=${q}`);
      for (const id of [refunds, cards, login]) expect({ q, id, listed: list.includes(id) }).toEqual({ q, id, listed: (found as readonly string[]).includes(id) });
    }
    const none = await read("/?q=nothing");
    expect(none.list).toContain("No Rule matches “nothing”.");

    const asked = await act(`/rules/${refunds}?q=trust&questions=open`, refunds, "question", "Always?");
    expect(asked.response.headers.get("location")).toBe(`/rules/${refunds}?q=trust&questions=open&result=question`);
    expect(asked.list).toContain("Open questions 1");
    expect(asked.list).toContain(refunds);
    expect(asked.list).not.toContain(login);
  });

  it("opens the address of an Area with only its Rules, set aside ones too, and a way to show the others (RULARK-164 v1)", async () => {
    const agent = await mcp();
    const create = async (area: string, sentence: string) => (await callTool(agent, "create_rule", { product: "SHOP", area, sentence })).id as string;
    const card = await create("Gift cards & refunds", "Gift cards expire.");
    const old = await create("Gift cards & refunds", "Refunds are free.");
    const login = await create("Gift cards", "Login is required.");
    await callTool(agent, "archive_rule", { id: old, reason: "Unwanted." });
    const areas = (await callTool(agent, "list_areas", { product: "SHOP" })).areas as { name: string; url: string }[];
    const address = areas.find((a) => a.name === "Gift cards & refunds")!.url.slice(origin.length);

    const { list, html } = await read(address);
    for (const id of [card, old]) expect(list).toContain(id);
    expect(list).not.toContain(login);
    expect(html).toContain('Area Gift cards &amp; refunds</span><span aria-hidden="true">✕</span><span class="hidden-text">, remove filter</span>');
    expect((await read("/?product=SHOP&area=Nowhere")).list).toContain("No Rule in Area Nowhere in Bookshop.");

    // Acting on a Rule keeps the list narrowed.
    const asked = await act(`/rules/${card}${address.slice(1)}`, card, "question", "Always?");
    expect(asked.list).not.toContain(login);
  });

  it("shows only the Rules a link chose, of several products, and moves to the next one among them (RULARK-307 v1, RULARK-308 v1, RULARK-083 v3)", async () => {
    const agent = await mcp();
    await callTool(agent, "register_product", { name: "Mail", prefix: "MAIL", request: "asked" });
    const create = async (product: string, sentence: string) => (await callTool(agent, "create_rule", { product, area: "Rules", sentence })).id as string;
    const first = await create("SHOP", "Refunds are free.");
    const left = await create("SHOP", "Login is required.");
    const last = await create("MAIL", "Mail is sent once.");
    const url = (await callTool(agent, "link_rules", { ids: [first.toLowerCase(), last, first] })).url as string;
    const query = `?rules=${first}%2C${last}`;
    expect(url).toBe(`${origin}/${query}`);

    const opened = await read(`/${query}`);
    for (const id of [first, last]) expect(opened.list).toContain(id);
    expect(opened.list).not.toContain(left);
    expect(opened.html).toContain('<a class="chip on" href="/">2 chosen Rules<span');

    const page = (await read(`/rules/${first}${query}`)).html;
    expect(page).toContain(`href="/rules/${last}${query}"`);
    const approved = await postForm(first, "approve", { reviewed: reviewedOn(page), rules: `${first},${last}` });
    expect(approved.headers.get("location")).toBe(`/rules/${last}${query}&result=approved&about=${first}`);
    const done = await postForm(last, "approve", { reviewed: reviewedOn((await read(`/rules/${last}${query}`)).html), rules: `${first},${last}` });
    expect(done.headers.get("location")).toBe(`/rules/${last}${query}&result=approved`);
  });

  it("says how many chosen Rules it does not show, and refuses a link to one (RULARK-309 v1, RULARK-310 v1)", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { product: "SHOP", area: "Rules", sentence: "Refunds are free." })).id as string;
    expect((await read(`/?rules=${id},SHOP-999,nonsense`)).list).toContain("2 chosen Rules are not shown.");
    const refused = await agent.callTool({ name: "link_rules", arguments: { ids: [id, "SHOP-999"] } });
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.content)).toContain("SHOP-999: no Rule that you can see has this id.");
  });

  it("shows each filter that is on with an X that turns off that one only (RULARK-176 v1)", async () => {
    await callTool(await mcp(), "create_rule", { product: "SHOP", area: "Rules", sentence: "Refunds." });
    const { html } = await read("/?q=refunds&refinement=marked&questions=open");
    expect(html).toContain('<a class="chip on" href="/?q=refunds&amp;refinement=marked">');
    expect(html).toContain('<a class="chip on" href="/?q=refunds&amp;questions=open">');
    expect((await read("/?q=refunds")).html).not.toContain('class="chip on');
  });

  it("counts on each filter the Rules it shows together with the search and the other filters (RULARK-167 v1)", async () => {
    const agent = await mcp();
    const create = async (sentence: string) => (await callTool(agent, "create_rule", { product: "SHOP", area: "Rules", sentence })).id as string;
    const refunds = await create("Refunds.");
    const cards = await create("Gift cards.");
    for (const id of [refunds, cards]) await postForm(id, "refinement", { marked: "yes" });
    await postForm(refunds, "question", { text: "Always?", target: "1" });
    await postForm(refunds, "question", { text: "Sure?", target: "1" });

    expect((await read("/")).list).toContain("Open questions 1 Agent wrote unasked 0 To refine 2");
    expect((await read("/?q=gift")).list).toContain("Open questions 0 Agent wrote unasked 0 To refine 1");
    expect((await read("/?questions=open")).list).toContain("To refine 1");
  });

  it("opens no Rule at its own address and says how many wait in each product (RULARK-214 v1, RULARK-216 v1)", async () => {
    const agent = await mcp();
    await callTool(agent, "register_product", { name: "Mail", prefix: "MAIL", request: "asked" });
    const id = (await callTool(agent, "create_rule", { product: "SHOP", area: "Checkout", sentence: "Refunds are free.", request: "asked" })).id as string;

    const home = await read("/");
    expect(home.rule).toContain("1 Rule waits for you");
    expect(home.rule).toMatch(/Bookshop 1 waiting for you Review 1 .*Mail Nothing waiting/);
    expect(home.html).not.toContain("name=\"reviewed\"");
    expect(home.html).toContain(`href="/rules/${id}?product=SHOP"`);
    expect((await read("/?product=SHOP")).rule).toContain(`Approve ${id} v1`);
  });

  it("lists at its own address the product of the last Rule the person had open (RULARK-217 v1)", async () => {
    const agent = await mcp();
    await callTool(agent, "register_product", { name: "Mail", prefix: "MAIL", request: "asked" });
    const create = async (product: string, sentence: string) => (await callTool(agent, "create_rule", { product, area: "Any", sentence, request: "asked" })).id as string;
    await create("SHOP", "Refunds are free.");
    const mail = await create("MAIL", "Mail is free.");

    const opened = await request(`/rules/${mail}`);
    const cookie = opened.headers.get("set-cookie")!.split(";")[0]!;
    const home = parts(await (await request("/", { headers: { cookie } })).text());
    expect(home.list).toContain("Mail is free.");
    expect(home.list).not.toContain("Refunds are free.");

    // A Rule that opens in an address naming a product counts; in one naming none, it does not.
    expect((await request("/?q=refunds")).headers.get("set-cookie")).toBeNull();
    expect((await request("/?product=SHOP")).headers.get("set-cookie")).toContain("last_product=SHOP;");
    const gone = parts(await (await request("/", { headers: { cookie: "last_product=NOPE" } })).text());
    expect(gone.list).toContain("Refunds are free.");
  });

  it("RULARK-203 v1: gives the command that connects Claude Code and the one that connects Codex, each named", async () => {
    const { rule } = await read("/");
    expect(rule).toContain(`Claude Code: claude mcp add --transport http rulark ${origin}/mcp`);
    expect(rule).toContain(`Codex: codex mcp add rulark --url ${origin}/mcp`);
  });

  it("shows a withdrawn change in the history, compared with the approved version it would have replaced", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { product: "SHOP", area: "Rules", sentence: "Kept wording." })).id as string;
    await approve(id);
    await callTool(agent, "change_rule", { id, changeReason: "Because.", sentence: "Unwanted wording." });
    await callTool(agent, "withdraw_pending_change", { id, reason: "Not wanted." });

    const { rule } = await read(`/rules/${id}`);
    expect(rule).toContain("v1 in effect");
    expect(rule).toMatch(/v2 Withdrawn by local user on [^:]+:\d\d UTC : Not wanted\./);
    expect(rule).toContain("What it would have changed in v1. It never took effect.");
  });

  it("changes nothing and says so when the Rule has no pending version", async () => {
    const id = (await callTool(await mcp(), "create_rule", { product: "SHOP", area: "Rules", sentence: "Once." })).id as string;
    await approve(id);

    const again = await approve(id.toLowerCase());
    expect(again.headers.get("location")).toBe(`/rules/${id}?result=nothing-to-approve`);
    expect((await read(`/rules/${id}?result=nothing-to-approve`)).rule).toContain(`Nothing was approved now: ${id} has no version waiting for approval, and v1 is in effect.`);
  });

  it("shows the changed examples in their new order, and says when the order changed", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { product: "SHOP", area: "Rules", sentence: "S.", examples: ["a <b>", "b", "Given a full refund, then it takes two days."] })).id as string;
    await approve(id);
    const last = "Given a full refund, then it takes two days.";
    const changeTo = async (examples: string[]) => {
      await callTool(agent, "change_rule", { id, changeReason: "Because.", examples });
      return /<h2 class="label">Examples<\/h2>(.*?)<\/ul>/.exec((await read(`/rules/${id}`)).html)![1]!.replaceAll(/<span class="hidden-text">(\w+): <\/span>/g, "$1 ");
    };
    const moved = "The examples changed order.";

    // The last copy of a repeated example is the added one.
    let shown = await changeTo(["a <b>", "b", last, "a <b>"]);
    expect(shown).toContain(`<li>a &lt;b&gt;</li><li>b</li><li>${last}</li><li><ins>Added a &lt;b&gt;</ins></li>`);
    expect(shown).not.toContain(moved);
    expect(await changeTo(["a <b>", "between", "b", last])).toContain("<li>a &lt;b&gt;</li><li><ins>Added between</ins></li><li>b</li>");
    // An example that keeps most of its words shows what changed in it.
    expect(await changeTo(["a <b>", "b", "Given a full refund, then it takes five days."])).toContain("then it takes <del>Removed two</del> <ins>Added five</ins> days.</li>");
    shown = await changeTo(["b", "a <b>", last, "c"]);
    expect(shown).toContain(moved);
    expect(shown).toContain(`<li>b</li><li>a &lt;b&gt;</li><li>${last}</li><li><ins>Added c</ins></li>`);
    // Reworded and moved at once.
    shown = await changeTo(["b", "Given a full refund, then it takes five days.", "a <b>"]);
    expect(shown).toContain(moved);
    expect(shown).toContain("takes <del>Removed two</del> <ins>Added five</ins> days.");
    expect((await approve(id)).headers.get("location")).toBe(`/rules/${id}?result=approved`);
  });

  it("refuses to approve a pending change replaced after the page was opened (RULARK-148 v1)", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { product: "SHOP", area: "Rules", sentence: "Seen by the PO." })).id as string;
    const page = await (await request(`/rules/${id}`)).text();
    await callTool(agent, "change_rule", { id, changeReason: "Because.", sentence: "Replaced after." });

    const stale = await postApprove(id, reviewedOn(page));
    expect(stale.headers.get("location")).toBe(`/rules/${id}?result=pending-changed`);
    expect(await callTool(agent, "get_rule", { id })).toMatchObject({ status: "pending", pending: { sentence: "Replaced after." } });
    expect((await read(stale.headers.get("location")!)).rule).toContain(`Nothing was approved or withdrawn: ${id} changed after you opened it.`);

    expect((await postApprove(id, "not json")).headers.get("location")).toBe(`/rules/${id}?result=pending-changed`);
  });

  // Submits the form that opens under an action, with text typed in. meanwhile runs between
  // opening the page and submitting.
  async function act(path: string, id: string, action: string, text: string, meanwhile = async (): Promise<unknown> => undefined) {
    const page = await (await request(path)).text();
    const form = new RegExp(`action="/rules/${id}/${action}"[^>]*>(.*?)</form>`).exec(page);
    if (!form) throw new Error(`no ${action} form for ${id} on ${path}`);
    const hidden = Object.fromEntries([...form[1]!.matchAll(/type="hidden" name="([^"]*)" value="([^"]*)"/g)].map(([, name, value]) => [name!, unescapeHtml(value!)]));
    await meanwhile();
    const response = await postForm(id, action, { ...hidden, text });
    const html = await (response.status === 303 ? await request(response.headers.get("location")!) : response).text();
    return { response, html, ...parts(html) };
  }

  it("asks, answers and withdraws, and shows each with its login", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { product: "SHOP", area: "Rules", sentence: "Kept wording." })).id as string;
    const path = `/rules/${id}`;
    await approve(id);

    const asked = await act(path, id, "question", "What about gift cards?");
    expect(asked.response.headers.get("location")).toBe(`${path}?result=question`);
    expect(asked.rule).toContain(`Your question is on ${id}.`);
    expect(asked.rule).toContain("What about gift cards? local user asked about v1 on");
    const answered = await act(path, id, "answer", "They are not refunded");
    expect(answered.rule).toContain(`Your answer is on ${id}.`);
    expect(answered.rule).toContain("They are not refunded local user answered on");

    await callTool(agent, "change_rule", { id, sentence: "Unwanted wording.", changeReason: "An idea" });
    const stale = await act(path, id, "withdraw", "Not this quarter", () => callTool(agent, "change_rule", { id, sentence: "Another wording.", changeReason: "An idea" }));
    expect(stale.response.status).toBe(409);
    expect(stale.rule).toContain("Nothing was withdrawn:");
    expect(stale.html).toMatch(/<textarea[^>]*>Not this quarter<\/textarea>/);
    expect(await callTool(agent, "get_rule", { id })).toMatchObject({ status: "pending" });
    const withdrawn = await act(path, id, "withdraw", "Not this quarter");
    expect(withdrawn.rule).toContain(`The change to ${id} is withdrawn. v1 stays in effect.`);
    expect(withdrawn.rule).toMatch(/v2 Withdrawn by local user on .* : Not this quarter/);
  });

  it("answers a question left on a version that another one replaced", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { product: "SHOP", area: "Rules", sentence: "Before." })).id as string;
    const path = `/rules/${id}`;
    await act(path, id, "question", "Always?");
    await callTool(agent, "change_rule", { id, sentence: "After." });
    const answered = await act(path, id, "answer", "Yes, always");
    expect(answered.rule).toMatch(/v1 Replaced by v2 .* Always\? .* Yes, always local user answered on/);
  });

  it("asks about the version the person chose when a change waits beside the version in effect", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { product: "SHOP", area: "Rules", sentence: "Before." })).id as string;
    await approve(id);
    await callTool(agent, "change_rule", { id, sentence: "After.", changeReason: "An idea" });
    const { html } = await read(`/rules/${id}`);
    expect([...html.matchAll(/<input type="radio" name="target" value="(\d)"( checked="")?/g)].map((m) => [m[1], m[2] !== undefined])).toEqual([["2", true], ["1", false]]);
    await postForm(id, "question", { target: "1", text: "Still true?" });
    expect(await callTool(agent, "get_rule", { id })).toMatchObject({ approved: { questions: [{ reason: "Still true?" }] }, pending: { questions: [] } });
  });

  it("moves a draft to the icebox, back, and to the archive, with the reason and login", async () => {
    const id = (await callTool(await mcp(), "create_rule", { product: "SHOP", area: "Rules", sentence: "Gift cards expire." })).id as string;
    const path = `/rules/${id}`;
    await act(path, id, "question", "All of them?");

    const iced = await act(path, id, "put_in_icebox", "Not a priority");
    expect(iced.rule).toContain(`${id} is in the icebox. You can take it out at any time.`);
    expect(iced.rule).toMatch(/In the icebox by local user on .* : Not a priority/);
    expect(iced.rule).toContain("It can be answered once the Rule is out of the icebox.");
    expect(iced.rule).not.toContain(`Approve ${id}`);
    expect(iced.list).toMatch(/Icebox 1 .* Gift cards expire\. local user: Not a priority/);

    const back = await act(path, id, "take_out_of_icebox", "Planning it");
    expect(back.rule).toContain(`${id} waits for approval again`);
    expect((await act(path, id, "archive", "Not wanted")).list).toMatch(/Archived 1 .* local user: Not wanted/);
    const { rule } = await act(path, id, "unarchive", "Wanted");
    for (const move of ["Put in the icebox", "Archived", "Brought back"]) expect(rule).toContain(`${move} by local user on`);
    // The address of an earlier outcome, opened after the Rule moved on.
    expect((await read(`${path}?result=archive`)).rule).toContain("someone moved it again since then");
  });

  it("marks a Rule for refinement, says who did, and shows only the marked ones (RULARK-126 v1, RULARK-127 v1, RULARK-139 v1)", async () => {
    const agent = await mcp();
    const create = async (sentence: string) => (await callTool(agent, "create_rule", { product: "SHOP", area: "Rules", sentence })).id as string;
    const id = await create("Refunds.");
    await create("Gift cards.");

    const set = await postForm(id, "refinement", { marked: "yes" });
    expect(set.headers.get("location")).toBe(`/rules/${id}?result=refinement`);
    const { rule, list } = await read(set.headers.get("location")!);
    expect(rule).toContain(`${id} is marked for refinement.`);
    expect(rule).toContain("Marked for refinement by local user");
    expect(rule).toContain("Remove refinement mark");
    expect(list).toContain("To refine 1");
    expect(list).toContain(`${id} New To refine Refunds.`);

    const only = (await read("/?refinement=marked")).list;
    expect(only).toContain("To refine 1 ✕");
    expect(only).toContain("Refunds.");
    expect(only).not.toContain("Gift cards.");

    await postForm(id, "refinement", { marked: "no" });
    expect((await read(`/rules/${id}`)).list).toContain("To refine 0");
    expect((await postForm(id, "refinement", {})).status).toBe(422);
  });

  it.each([
    { away: "put_in_icebox", back: "take_out_of_icebox", place: "Icebox" },
    { away: "archive", back: "unarchive", place: "Archived" },
  ])("$away removes the mark for refinement, and $back does not bring it back (RULARK-157 v3)", async ({ away, back, place }) => {
    const id = (await callTool(await mcp(), "create_rule", { product: "SHOP", area: "Rules", sentence: "Refunds." })).id as string;
    const path = `/rules/${id}`;
    await postForm(id, "refinement", { marked: "yes" });

    const aside = await act(path, id, away, "Not now");
    expect(aside.rule).not.toContain("Marked for refinement");
    expect(aside.list).toMatch(new RegExp(`${place} 1 .*Refunds\\.`));
    expect(aside.list).not.toContain("To refine Refunds.");
    expect(aside.list).toContain("To refine 0");

    const returned = await act(path, id, back, "Wanted");
    expect(returned.rule).toContain("Mark for refinement");
    expect(returned.list).toContain("To refine 0");
  });

  it("keeps a Rule marked when its pending change is withdrawn (RULARK-158 v1)", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { product: "SHOP", area: "Rules", sentence: "Refunds." })).id as string;
    await approve(id);
    await callTool(agent, "change_rule", { id, sentence: "Faster refunds.", changeReason: "Why" });
    await postForm(id, "refinement", { marked: "yes" });

    const { rule, list } = await act(`/rules/${id}`, id, "withdraw", "Not this quarter");
    expect(rule).toContain("v1 in effect");
    expect(rule).toContain("Marked for refinement by local user");
    expect(list).toContain("To refine 1");
  });

  it("refuses to approve a marked Rule, also from a page opened before the mark, and offers to remove it (RULARK-140 v2)", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { product: "SHOP", area: "Rules", sentence: "Refunds." })).id as string;
    const reviewed = reviewedOn(await (await request(`/rules/${id}`)).text());
    await postForm(id, "refinement", { marked: "yes" });

    const late = await postApprove(id, reviewed, { origin });
    expect(late.headers.get("location")).toBe(`/rules/${id}?result=marked`);
    const blocked = await read(late.headers.get("location")!);
    expect(blocked.rule).toContain(`Nothing was approved: ${id} is marked for refinement.`);
    expect(blocked.rule).toContain("Cannot be approved while marked for refinement");
    expect(blocked.rule.match(/Remove refinement mark/g)).toHaveLength(1);
    expect(blocked.rule).not.toContain(`Approve ${id}`);
    expect(await callTool(agent, "get_rule", { id })).toMatchObject({ status: "pending" });

    await postForm(id, "refinement", { marked: "no" });
    expect((await read(`/rules/${id}`)).rule).toContain(`Approve ${id} v1`);
    expect(await callTool(agent, "get_rule", { id })).toMatchObject({ status: "pending" });
    await approve(id);
    expect(await callTool(agent, "get_rule", { id })).toMatchObject({ status: "approved" });
  });

  it("sets the priority of a Rule in effect, with nothing left to approve, and shows it in the list (RULARK-096 v1)", async () => {
    const id = (await callTool(await mcp(), "create_rule", { product: "SHOP", area: "Rules", sentence: "Refunds." })).id as string;
    await approve(id);
    expect((await read("/")).list).not.toContain("priority");

    const set = await postForm(id, "priority", { priority: "high", q: "refunds" });
    expect(set.headers.get("location")).toBe(`/rules/${id}?q=refunds&result=priority`);
    const { html, list, rule } = await read(set.headers.get("location")!);
    expect(rule).toContain(`${id} has High priority.`);
    expect(rule).toContain("v1 in effect");
    expect(list).toContain(`${id} High priority Not taken to build Refunds.`);
    expect(html).toMatch(/value="high" aria-pressed="true"[^]*value="normal" aria-pressed="false"/);

    const unknown = await postForm(id, "priority", { priority: "urgent" });
    expect(unknown.status).toBe(422);
    expect(parts(await unknown.text()).rule).toContain("Nothing was changed: Choose High, Normal or Low.");
  });

  it("shows on each action whether the person did it in the web app or their agent did it over MCP, with what the agent declared (RULARK-102 v2, RULARK-104 v2)", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { product: "SHOP", area: "Rules", sentence: "Refunds.", request: "unasked" })).id as string;
    const path = `/rules/${id}`;
    const signed = async () => visibleText(await (await request(path)).text(), { origins: true });
    expect(await signed()).toContain("Written by local user Agent · says nobody asked");

    await approve(id);
    await callTool(agent, "set_priority", { id, priority: "high", request: "asked" });
    await act(path, id, "question", "All of them?");
    await callTool(agent, "take_delta", { id, version: 1, request: "step" });
    await callTool(agent, "record_pull_request", { id, version: 1, pullRequest: "https://github.com/acme/shop/pull/1", request: "step" });
    const page = await signed();
    expect(page).toContain("approved by local user In the web app");
    expect(page).toContain("Priority set by local user Agent · says local user asked");
    expect(page).toContain("local user In the web app asked about v1");
    expect(page).toContain("local user Agent · says it was a step of a request took v1 to build");
    expect(page).toContain("Pull request recorded by local user Agent · says it was a step of a request");
    expect(page).toContain("Taken by local user Agent · says it was a step of a request");

    // Neither a change that keeps the text nor the same pull request again changes who did it.
    await callTool(agent, "record_pull_request", { id, version: 1, pullRequest: "https://github.com/acme/shop/pull/1", request: "unasked" });
    expect(await signed()).toContain("Pull request recorded by local user Agent · says it was a step of a request");

    const question = ((await callTool(agent, "get_rule", { id })).approved as { questions: { id: number }[] }).questions[0]!.id;
    await callTool(agent, "answer_question", { id, question, answer: "Yes.", request: "asked" });
    await callTool(agent, "release_delta", { id, version: 1, reason: "Wrong repository.", request: "unasked" });
    await callTool(agent, "change_rule", { id, sentence: "Refunds take 5 days.", changeReason: "Faster.", request: "step" });
    await callTool(agent, "change_rule", { id, changeReason: "Faster.", request: "unasked" });
    expect(await signed()).toContain("Written by local user Agent · says it was a step of a request");
    // Another reason for the change is another text of the version.
    await callTool(agent, "change_rule", { id, changeReason: "Cheaper.", request: "unasked" });
    expect(await signed()).not.toContain("Written by local user Agent · says it was a step of a request");
    await callTool(agent, "withdraw_pending_change", { id, reason: "No.", request: "asked" });
    const after = await signed();
    expect(after).toContain("local user Agent · says local user asked answered on");
    expect(after).toContain("local user Agent · says nobody asked released the Delta up to v1");
    expect(after).toContain("Withdrawn by local user Agent · says local user asked");

    // A Rule set aside still says who wrote the text that waits.
    const aside = (await callTool(agent, "create_rule", { product: "SHOP", area: "Rules", sentence: "Gift cards expire.", request: "unasked" })).id as string;
    await act(`/rules/${aside}`, aside, "put_in_icebox", "Later");
    const iced = visibleText(await (await request(`/rules/${aside}`)).text(), { origins: true });
    expect(iced).toContain("In the icebox by local user In the web app");
    expect(iced).toContain("Written by local user Agent · says nobody asked");

    expect((await callTool(agent, "get_rule", { id })).approved).toMatchObject({ createdBy: "local user", createdVia: "unasked", questions: [{ askedVia: "web" }] });
  });

  it("says when the origin of an action was not recorded, and that an approval was in the web app (RULARK-102 v2)", async () => {
    const id = (await callTool(await mcp(), "create_rule", { product: "SHOP", area: "Rules", sentence: "Refunds." })).id as string;
    await approve(id);
    await act(`/rules/${id}`, id, "question", "All of them?");
    // As a question asked before Rulark recorded where actions come from.
    const client = new pg.Client(clientConfig());
    await client.connect();
    await client.query("set search_path to space_1");
    await client.query("update version_questions set asked_via = null");
    await client.end();

    const page = visibleText(await (await request(`/rules/${id}`)).text(), { origins: true });
    expect(page).toContain("local user Origin not recorded asked about v1");
    expect(page).toContain("approved by local user In the web app");
  });

  it("marks in the list each Rule an agent wrote without being asked for that change, and can show only those (RULARK-125 v1)", async () => {
    const agent = await mcp();
    const create = async (sentence: string, request: string) => (await callTool(agent, "create_rule", { product: "SHOP", area: "Rules", sentence, request })).id as string;
    const own = await create("Refunds take 5 days.", "unasked");
    const changed = await create("Gift cards expire.", "asked");
    const asked = await create("Taxes are shown.", "asked");
    const old = await create("Carts are kept.", "unasked");
    await approve(own);
    await approve(changed);
    await callTool(agent, "change_rule", { id: changed, sentence: "Gift cards never expire.", changeReason: "Law.", request: "step" });
    // As a Rule written before Rulark recorded where actions come from.
    const client = new pg.Client(clientConfig());
    await client.connect();
    await client.query("update space_1.rule_versions set created_via = null, created_by = null where rule_id = (select id from space_1.rules order by id desc limit 1)");
    await client.end();

    const rows = async (path: string) => {
      const html = await (await request(path)).text();
      return [...html.matchAll(/<a class="row"[^]*?<\/a>/g)].map(([row]) => [/SHOP-\d+/.exec(row)![0], row.includes('class="wrote"')]);
    };
    // The changed Rule is listed where its change waits, marked, and where it is in effect, showing the text without the mark.
    expect(await rows("/")).toEqual([[changed, true], [asked, false], [old, false], [own, true], [changed, false]]);
    expect(await rows("/?written=agent")).toEqual([[changed, true], [own, true], [changed, false]]);
    expect((await read("/")).list).toContain("Agent wrote unasked 2");
  });

  it("archives the Rules picked in the list with one reason, or none of them (RULARK-016 v3, RULARK-078 v1)", async () => {
    const agent = await mcp();
    const ids: string[] = [];
    for (const sentence of ["Refunds.", "Gift cards.", "Taxes."]) ids.push((await callTool(agent, "create_rule", { product: "SHOP", area: "Rules", sentence })).id as string);
    const archive = (picked: string[]) =>
      request("/archive", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", origin },
        body: new URLSearchParams([...picked.map((id) => ["id", id]), ["text", "We gave up"]]).toString(),
      });
    const offered = (html: string) => [...html.matchAll(/<input type="checkbox" name="id" value="([^"]+)"( form="archive")( checked="")?/g)].map((m) => [m[1], m[3] !== undefined]);

    await approve(ids[0]!);
    await approve(ids[2]!);
    await callTool(agent, "take_delta", { id: ids[2]!, version: 1 });
    const refused = await archive(ids);
    expect(refused.status).toBe(422);
    const page = await refused.text();
    expect(parts(page).list).toContain(`Nothing was changed: local user took the Delta of ${ids[2]} up to v1.`);
    expect(parts(page).list).toContain("We gave up");
    // What can be archived stays picked; the taken Rule is no longer offered.
    expect(offered(page)).toEqual([[ids[1], true], [ids[0], true]]);

    const done = await archive(ids.slice(0, 2));
    const { rule, list } = await read(done.headers.get("location")!);
    expect(rule).toContain("2 Rules are archived. You can unarchive each one at any time.");
    expect(rule).toMatch(/Archived by local user on .* : We gave up/);
    expect(rule).not.toContain("Nobody took v1");
    expect(list).toMatch(/In effect 1 .* Archived 2 .* local user: We gave up .* local user: We gave up/);

    const back = await act(`/rules/${ids[0]}`, ids[0]!, "unarchive", "We want it");
    expect(back.rule).toContain(`${ids[0]} v1 is in effect again.`);
  });

  it("says nothing changed, and why, when the Rule refuses the action, and keeps the text", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { product: "SHOP", area: "Rules", sentence: "Draft." })).id as string;
    const path = `/rules/${id}`;
    const blank = await act(path, id, "archive", "  ");
    expect(blank.response.status).toBe(422);
    expect(blank.rule).toContain("Nothing was changed: reason must not be blank.");

    const page = await read(path);
    const late = await act(path, id, "question", "Which cards?", async () => postForm(id, "archive", { text: "Not wanted" }));
    expect(late.response.status).toBe(422);
    expect(late.rule).toContain(`${id} is archived. Unarchive it first.`);
    expect(late.rule).toContain("What you wrote: Which cards?");

    const stale = await postApprove(id, reviewedOn(page.html));
    expect(stale.status).toBe(422);
    expect(await stale.text()).toContain(`${id} is archived. Unarchive it first.`);
  });

  it("shows who took and released a Delta, and never the status Ticketed (RULARK-006 v1, RULARK-008 v1, RULARK-011 v1)", async () => {
    const agent = await mcp();
    const id = (await callTool(agent, "create_rule", { product: "SHOP", area: "Rules", sentence: "Refunds." })).id as string;
    await approve(id);
    expect((await read(`/rules/${id}`)).rule).toContain("Nobody took v1 to build yet.");

    await callTool(agent, "take_delta", { id, version: 1 });
    const taken = await read(`/rules/${id}`);
    expect(taken.rule).toContain("local user took v1 to build on");
    expect(taken.list).toContain(`${id} Taken by local user`);
    expect(taken.html).not.toContain("Ticketed");
    await callTool(agent, "change_rule", { id, sentence: "Faster refunds.", changeReason: "Asked" });
    expect((await read(`/rules/${id}`)).rule).toContain("local user took v1 to build on");

    await callTool(agent, "release_delta", { id, version: 1, reason: "Not starting this week" });
    const { rule } = await read(`/rules/${id}`);
    expect(rule).toContain("Nobody took v1 to build yet.");
    expect(rule).toMatch(/local user released the Delta up to v1 on .* : Not starting this week local user took the Delta up to v1 on/);
  });

  it("refuses an Approve submitted from another site", async () => {
    const id = (await callTool(await mcp(), "create_rule", { product: "SHOP", area: "Rules", sentence: "Pending." })).id as string;

    const crossSite = await approve(id, { origin: "https://evil.example" });
    expect(crossSite.status).toBe(403);
    expect(await callTool(await mcp(), "get_rule", { id })).toMatchObject({ status: "pending" });
  });

  it("answers an unknown or malformed Rule id, or an unknown page, with a not-found page", async () => {
    for (const id of ["SHOP-999", "nope"]) {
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

    const response = await request("/rules/SHOP-001", {}, { db: createDb(closed), log: (event, fields) => logs.push({ event, fields }) });

    expect(response.status).toBe(500);
    expect(await response.text()).toContain("Something went wrong");
    expect(logs).toEqual([
      { event: "web.request_failed", fields: { method: "GET", path: "/rules/SHOP-001", ruleId: "SHOP-001", error: expect.objectContaining({ stack: expect.any(String) }) } },
    ]);

    const form = { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin }, body: "id=SHOP-001&id=SHOP-002&text=Why" };
    await request("/archive", form, { db: createDb(closed), log: (event, fields) => logs.push({ event, fields }) });
    expect(logs[1]).toMatchObject({ event: "web.request_failed", fields: { path: "/archive", ruleId: "SHOP-001, SHOP-002" } });
  });
});

describe("withdrawing an approval in the web app (RULARK-119 v2)", () => {
  async function twice(): Promise<string> {
    const agent = await mcp();
    const { id } = (await callTool(agent, "create_rule", { product: "SHOP", area: "Checkout", sentence: "Refunds take 5 days." })) as { id: string };
    await approve(id);
    await callTool(agent, "change_rule", { id, sentence: "Refunds take 2 days.", changeReason: "Faster." });
    await approve(id);
    return id;
  }
  const withdraw = async (id: string, target: string, text: string, headers?: Record<string, string>) => {
    const seen = /name="seen" value="([^"]*)"/.exec(await (await request(`/rules/${id}`)).text())?.[1] ?? "";
    return postForm(id, "withdraw_approval", { target, text, seen: unescapeHtml(seen) }, headers);
  };

  it("says what will happen, then shows the version waiting again with who approved and who withdrew", async () => {
    const id = await twice();
    expect((await read(`/rules/${id}`)).rule).toContain("Why withdraw the approval of v2? v2 waits for approval again.");

    const response = await withdraw(id, "2", "Approved by mistake.");
    expect(response.headers.get("location")).toBe(`/rules/${id}?result=withdraw_approval`);
    const { rule, list } = await read(response.headers.get("location")!);
    expect(rule).toContain(`The approval of ${id} v2 is withdrawn. Agents get v1. v2 waits for approval.`);
    expect(rule).toContain("v2 waits for approval since local user withdrew its approval on");
    expect(rule).toMatch(/local user approved v2 on .*/);
    const origins = visibleText(await (await request(`/rules/${id}`)).text(), { origins: true });
    expect(origins).toContain("since local user In the web app withdrew its approval on");
    expect(origins).toContain("local user In the web app withdrew the approval of v2 on");
    expect(rule).toMatch(/local user withdrew the approval of v2 on [^:]+:\d\d[^:]*: Approved by mistake\./);
    expect(list).toContain("Approval withdrawn");
    expect(await callTool(await mcp(), "get_rule", { id })).toMatchObject({ approved: { number: 1 }, pending: { number: 2, approvedBy: null, approvalWithdrawals: [{ reason: "Approved by mistake." }] } });

    await approve(id);
    expect((await read(`/rules/${id}`)).rule).toContain("v2 in effect approved by local user");
  });

  it("names the version just withdrawn, and the one that replaced a version in the history", async () => {
    const id = await twice();
    await withdraw(id, "2", "Approved by mistake.");
    await withdraw(id, "1", "Also wrong.");
    expect((await read(`/rules/${id}?result=withdraw_approval`)).rule).toContain(`The approval of ${id} v1 is withdrawn.`);
    const agent = await mcp();
    await callTool(agent, "change_rule", { id, sentence: "Refunds take 3 days.", changeReason: "Faster." });
    expect((await read(`/rules/${id}`)).rule).toContain("Replaced by v3 on");
  });

  it("refuses a form from a page that did not show the change now waiting (RULARK-148 v1)", async () => {
    const id = await twice();
    const page = await (await request(`/rules/${id}`)).text();
    const seen = unescapeHtml(/name="seen" value="([^"]*)"/.exec(page)![1]!);
    await callTool(await mcp(), "change_rule", { id, sentence: "Refunds take 1 day.", changeReason: "Faster." });
    const response = await postForm(id, "withdraw_approval", { target: "2", text: "Wrong.", seen });
    expect(response.status).toBe(409);
    expect(parts(await response.text()).rule).toContain(`Nothing was withdrawn: ${id} changed after you opened it.`);
  });

  it("refuses to withdraw a change or an approval from a page whose approval or take changed (RULARK-148 v1)", async () => {
    const id = await twice();
    const agent = await mcp();
    await callTool(agent, "change_rule", { id, sentence: "Refunds take 1 day.", changeReason: "Faster." });
    const page = await (await request(`/rules/${id}`)).text();
    const reviewed = unescapeHtml(/action="\/rules\/[^"]*\/withdraw"[^>]*>.*?name="reviewed" value="([^"]*)"/.exec(page)![1]!);
    const seen = unescapeHtml(/name="seen" value="([^"]*)"/.exec(page)![1]!);

    // Someone takes the version in effect to build.
    await callTool(agent, "take_delta", { id, version: 2, request: "step" });
    const taken = await postForm(id, "withdraw_approval", { target: "2", text: "Wrong.", seen });
    expect(taken.status).toBe(409);
    expect(parts(await taken.text()).rule).toContain(`Nothing was withdrawn: ${id} changed after you opened it.`);

    await withdraw(id, "2", "Wrong.");
    const moved = await postForm(id, "withdraw", { text: "Not now.", reviewed });
    expect(moved.status).toBe(409);
    expect(await callTool(agent, "get_rule", { id })).toMatchObject({ approved: { number: 1 }, pending: { number: 3 } });
  });

  it("keeps the text of a refused form, and refuses a form sent from another site", async () => {
    const id = await twice();
    expect((await withdraw(id, "2", "Wrong.", { origin: "http://evil.test" })).status).toBe(403);
    const stale = await withdraw(id, "1", "Wrong.");
    expect(stale.status).toBe(422);
    const { rule } = parts(await stale.text());
    expect(rule).toContain(`Nothing was changed: v1 of ${id} is not in effect, so it has no approval to withdraw.`);
    expect((await read(`/rules/${id}`)).rule).toContain("v2 in effect");
  });
});

describe("actions from a page that is out of date", () => {
  let client: Client;
  beforeEach(async () => {
    client = await mcp();
    await callTool(client, "register_product", { name: "Shop", prefix: "SHOP", request: "asked" });
  });

  const create = async (sentence: string) => (await callTool(client, "create_rule", { request: "asked", product: "SHOP", area: "Checkout", sentence })).id as string;
  const change = (id: string, args: Record<string, unknown>) => callTool(client, "change_rule", { request: "asked", id, ...args });
  const ask = (id: string) => callTool(client, "question_version", { request: "asked", id, version: 1, reason: "Why?" });
  const rule = async (id: string) => (await callTool(client, "get_rule", { id })) as { place: string; status: string; pending: { questions: unknown[] } | null; approved: { questions: unknown[] } | null };
  const page = async (id: string) => (await request(`/rules/${id}`)).text();
  const sent = (html: string, form: string) => unescapeHtml(new RegExp(`action="/rules/[A-Z0-9-]+/${form}"[^]*?name="textSeen" value="([^"]*)"`).exec(html)![1]!);

  it("refuses a question about a version rewritten since, and keeps what was typed (RULARK-257 v1)", async () => {
    const id = await create("Old.");
    const seen = sent(await page(id), "question");
    await change(id, { examples: ["New example."] });
    const refused = await postForm(id, "question", { target: "1", text: "Why old?", textSeen: seen });
    const html = await refused.text();
    expect(html).toContain(`Nothing was changed: ${id} changed after you opened this page.`);
    expect(html).toContain("Why old?</textarea>");
    expect((await rule(id)).pending!.questions).toEqual([]);
  });

  it("records a question about the approved version when only a change was added since (RULARK-257 v1)", async () => {
    const id = await create("Old.");
    await approve(id);
    const seen = sent(await page(id), "question");
    await change(id, { sentence: "New.", changeReason: "Because." });
    await postForm(id, "question", { target: "1", text: "Why?", textSeen: seen });
    expect((await rule(id)).approved!.questions).toHaveLength(1);
  });

  it("refuses to archive a Rule rewritten or approved since (RULARK-258 v1)", async () => {
    const rewritten = await create("Old.");
    const seen = sent(await page(rewritten), "archive");
    await change(rewritten, { sentence: "New." });
    const refused = await postForm(rewritten, "archive", { text: "Useless.", textSeen: seen });
    expect(await refused.text()).toContain("Useless.</textarea>");
    expect((await rule(rewritten)).place).toBe("active");

    const approved = await create("Kept.");
    const before = sent(await page(approved), "archive");
    await approve(approved);
    await postForm(approved, "archive", { text: "Useless.", textSeen: before });
    expect((await rule(approved)).place).toBe("active");
  });

  it("archives none of the Rules picked when one was rewritten since, and names it (RULARK-258 v1, RULARK-078 v1)", async () => {
    const [same, changed] = [await create("One."), await create("Two.")];
    const list = await (await request("/")).text() + (await page(same));
    const seen = [same, changed].map((id) => new RegExp(`name="textSeen" value="(${id}:[^"]*)"`).exec(list)![1]!);
    await change(changed, { sentence: "Two, rewritten." });
    const refused = await request("/archive", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams([["id", same], ["id", changed], ["text", "Useless."], ...seen.map((s) => ["textSeen", s])]).toString(),
    });
    expect(await refused.text()).toContain(`Nothing was changed: ${changed} changed after you opened this page.`);
    expect([(await rule(same)).place, (await rule(changed)).place]).toEqual(["active", "active"]);
  });

  it("sends the new mark of a changed Rule that the search leaves out of the refusal (RULARK-258 v1)", async () => {
    const id = await create("Old.");
    const seen = new RegExp(`name="textSeen" value="(${id}:[^"]*)"`).exec(await page(id))![1]!;
    await change(id, { sentence: "New." });
    const refused = await request("/archive", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin },
      body: new URLSearchParams({ id, text: "Useless.", textSeen: seen, q: "nothing" }).toString(),
    });
    const mark = new RegExp(`name="textSeen" value="(${id}:[^"]*)"`).exec(await refused.text())?.[1];
    expect(mark).toBeDefined();
    expect(mark).not.toBe(seen);
  });

  it("refuses an approval from a page loaded before a question, then approves from the page that shows it (RULARK-259 v1)", async () => {
    const id = await create("Old.");
    const reviewed = reviewedOn(await page(id));
    await ask(id);
    const refused = await postApprove(id, reviewed);
    expect(refused.headers.get("location")).toBe(`/rules/${id}?result=question-asked`);
    expect((await rule(id)).status).toBe("pending");
    expect(await (await request(refused.headers.get("location")!)).text()).toContain("someone asked a question");
    await approve(id);
    expect((await rule(id)).status).toBe("approved");
  });
});

describe("preferences without sign-in", () => {
  it("keeps them in a cookie of the browser (RULARK-252 v1, RULARK-253 v1, RULARK-272 v1)", async () => {
    const save = (path: string, fields: Record<string, string>, cookie = "") => request(path, { method: "POST", headers: { origin, cookie }, body: new URLSearchParams(fields) });
    const cookieOf = (response: Response) => response.headers.get("set-cookie")!.split(";")[0]!;
    const chosen = cookieOf(await save("/preferences", { theme: "dark" }));
    const both = cookieOf(await save("/preferences/last-change-view", { lastChangeView: "both" }, chosen));
    const page = await (await request("/preferences", { headers: { cookie: both } })).text();
    expect(page).toMatch(/<html lang="en" data-theme="dark" data-dates="english" data-change-view="both">/);
  });
});
