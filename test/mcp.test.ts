import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { SpaceDb } from "../src/core/texts";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createApp } from "../src/app";
import pg from "pg";
import { createDb, type Db } from "../src/db/client";
import { describeError, type Log } from "../src/log";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { clientConfig } from "#test-env";
import { approvePending, withTestDb } from "./db";
import { connectMcp, declaring, failOnLog } from "./mcp-client";

let db: SpaceDb;
let close: () => Promise<void>;

beforeEach(async () => {
  ({ db, close } = await withTestDb());
});
afterEach(async () => {
  await close();
});

function connect({ app = { db, log: failOnLog } }: { app?: { db: Db; log: Log } } = {}): Promise<Client> {
  return connectMcp(app);
}

function data(result: Awaited<ReturnType<Client["callTool"]>>) {
  return result.structuredContent as Record<string, unknown>;
}

describe("MCP", () => {
  it("offers no tool that approves a rule (fitness function)", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([
      "answer_question",
      "archive_rule",
      "archive_rules",
      "change_product",
      "change_rule",
      "connect_repository",
      "create_rule",
      "disconnect_repository",
      "get_repository_setup",
      "get_rule",
      "get_rules",
      "list_areas",
      "list_deltas",
      "list_open_questions",
      "list_products",
      "list_rules",
      "put_in_icebox",
      "question_version",
      "record_pull_request",
      "register_product",
      "release_delta",
      "set_priority",
      "set_refinement",
      "take_delta",
      "take_out_of_icebox",
      "unarchive_rule",
      "withdraw_pending_change",
    ]);
    for (const tool of tools) {
      expect(tool.name).not.toMatch(/approv/i);
      expect(Object.keys(tool.inputSchema.properties ?? {}).join(" ")).not.toMatch(/approv|status/i);
    }
  });

  it("RULARK-202 v1: marks as read-only each tool that only reads, and no other", async () => {
    const { tools } = await (await connect()).listTools();
    expect(tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name).sort()).toEqual([
      "get_repository_setup",
      "get_rule",
      "get_rules",
      "list_areas",
      "list_deltas",
      "list_open_questions",
      "list_products",
      "list_rules",
    ]);
  });

  describe("repository setup", () => {
    async function setup(products: string[]) {
      const client = await connect();
      for (const [name, prefix] of [["Bookshop", "SHOP"], ["Mail", "MAIL"]]) {
        await client.callTool({ name: "register_product", arguments: { name, prefix } });
      }
      return data(await client.callTool({ name: "get_repository_setup", arguments: { products } })) as { block: string; instructions: string };
    }

    it("gives one marked block with each product asked for and the address of this Rulark (RULARK-239 v1)", async () => {
      const { block, instructions } = await setup(["shop", "MAIL"]);

      expect(block.match(/<!-- rulark:start -->[^]*<!-- rulark:end -->/g)).toEqual([block]);
      expect(block).toContain("Bookshop (prefix SHOP), Mail (prefix MAIL)");
      expect(block).toMatch(/at http:\/\/\S+\/mcp \(MCP\)/);
      expect(instructions).toContain("creating the file if there is none");
    });

    it("says to replace only the block, to import AGENTS.md, to wait for a yes and how to remove it (RULARK-240 v1, RULARK-241 v1, RULARK-244 v1, RULARK-245 v2)", async () => {
      const { instructions } = await setup(["SHOP"]);

      expect(instructions).toContain("replace only that block");
      expect(instructions).toContain("add one import");
      expect(instructions).toContain("change no file until they say yes");
      expect(instructions).toContain("delete the block from AGENTS.md");
      expect(instructions).toContain("BetoFrega/rulark/send-status");
      expect(instructions).toContain("disconnect_repository");
      expect(instructions).toContain("neither change a file nor disconnect anything until they say yes");
    });

    it("tells an agent what to do with Rules while it builds (RULARK-242 v1, RULARK-243 v1, RULARK-246 v1, RULARK-247 v1, RULARK-248 v1)", async () => {
      const { block } = await setup(["SHOP"]);

      expect(block).toContain("Build only the approved version");
      expect(block).toContain("When you cannot reach Rulark, say so");
      expect(block).toContain("the Rule versions the change implements that nobody approved yet");
      expect(block).toContain("record the open choice on it");
      expect(block).toContain("Build their answer, and store it as a pending Rule");
    });
  });

  it("tells an agent which of a given up and a postponed Rule is archived (RULARK-172 v1), and to ask when it cannot tell (RULARK-173 v1)", async () => {
    const client = await connect();
    const { tools } = await client.listTools();
    const description = (name: string) => tools.find((t) => t.name === name)?.description;

    expect(description("archive_rule")).toContain("Archive a Rule the person has given up on");
    expect(description("archive_rule")).toContain("never archive a Rule they are only postponing");
    expect(description("archive_rule")).toContain("Being told just to archive it is enough");
    expect(description("put_in_icebox")).toContain("a Rule they have given up on goes to archive_rule");
    for (const name of ["archive_rule", "put_in_icebox"]) expect(description(name)).toContain("ask before moving it");
  });

  it("creates a rule and reads it back (RULARK-165 v1)", async () => {
    const client = await connect();
    const created = data(
      await client.callTool({
        name: "create_rule",
        arguments: {
          product: "SHOP",
          area: "Rules",
          sentence: "An approved rule version never changes.",
          examples: ["Given SHOP-001 approved at v1, when someone edits it, then v1 stays the same."],
          reason: "Readers must be able to trust what was approved.",
        },
      }),
    );
    expect(created).toMatchObject({ id: expect.stringMatching(/^SHOP-\d{3,}$/), status: "pending" });
    expect(created.url).toBe(`http://rulark.test/rules/${created.id}`);

    const read = data(await client.callTool({ name: "get_rule", arguments: { id: created.id } }));
    expect(read).toMatchObject({
      id: created.id,
      area: "Rules",
      url: created.url,
      status: "pending",
      approved: null,
      pending: { number: 1, sentence: "An approved rule version never changes." },
    });

    expect(data(await client.callTool({ name: "list_areas", arguments: { product: "shop" } }))).toEqual({
      areas: [{ name: "Rules", url: "http://rulark.test/?product=SHOP&area=Rules" }],
    });
    expect(data(await client.callTool({ name: "list_rules", arguments: { product: "SHOP", area: "Rules" } }))).toEqual({
      rules: [{ id: created.id, area: "Rules", sentence: "An approved rule version never changes.", status: "pending", place: "active", priority: "normal", markedForRefinement: false, lastMove: null, marks: { merged: null, deployed: null, tested: null }, url: created.url }],
    });
  });

  it("changes an approved rule; readers keep the approved version and are told a pending one exists", async () => {
    const client = await connect();
    const { id } = data(await client.callTool({ name: "create_rule", arguments: { product: "SHOP", area: "Rules", sentence: "Old." } })) as { id: string };
    await approvePending(db, id, "Beto");

    const changed = data(await client.callTool({ name: "change_rule", arguments: { id, changeReason: "Because.", sentence: "New." } }));
    expect(changed).toMatchObject({ status: "pending", approved: { number: 1, sentence: "Old." }, pending: { number: 2, sentence: "New." } });

    const read = data(await client.callTool({ name: "get_rule", arguments: { id } }));
    expect(read).toMatchObject({ approved: { sentence: "Old." }, pending: { sentence: "New." } });
    expect(read.note).toBe(`v1 is approved and in effect. v2 is pending until a person approves it in the Rulark web app.`);

    const unknown = await client.callTool({ name: "change_rule", arguments: { id: "SHOP-999", sentence: "X." } });
    expect(unknown.isError).toBe(true);
    expect(JSON.stringify(unknown.content)).toMatch(/SHOP-999 does not exist/);
  });

  it("clears the reason with null and withdraws a pending change", async () => {
    const client = await connect();
    const { id } = data(await client.callTool({ name: "create_rule", arguments: { product: "SHOP", area: "Rules", sentence: "Old.", reason: "Why." } })) as { id: string };
    await approvePending(db, id, "Beto");

    const cleared = data(await client.callTool({ name: "change_rule", arguments: { id, changeReason: "Because.", reason: null } }));
    expect(cleared).toMatchObject({ approved: { reason: "Why." }, pending: { number: 2, reason: null } });

    const withdrawn = data(await client.callTool({ name: "withdraw_pending_change", arguments: { id, reason: "Not wanted." } }));
    expect(withdrawn).toEqual({
      id,
      product: { name: "Bookshop", prefix: "SHOP" },
      area: "Rules",
      url: `http://rulark.test/rules/${id}`,
      wasApproved: true,
      status: "approved",
      place: "active",
      priority: "normal",
      priorityBy: null,
      priorityVia: null,
      refinement: null,
      approved: expect.objectContaining({ number: 1, reason: "Why." }),
      pending: null,
      moves: [],
      takes: [],
      marks: { merged: null, deployed: null, tested: null },
    });

    const again = await client.callTool({ name: "withdraw_pending_change", arguments: { id, reason: "Again." } });
    expect(again.isError).toBe(true);
    expect(JSON.stringify(again.content)).toContain(`${id} has no pending change to withdraw.`);
  });

  it("refuses a call that changes something about a Rule without saying whether the person asked (RULARK-103 v2)", async () => {
    // Without the declaration that the other tests get by default.
    const transport = new StreamableHTTPClientTransport(new URL("http://rulark.test/mcp"), { fetch: async (input, init) => createApp({ db, log: failOnLog }).fetch(new Request(input, init)) });
    const bare = new Client({ name: "test", version: "0.0.0" });
    await bare.connect(transport);

    const { tools } = await bare.listTools();
    const declare = tools.filter((t) => (t.inputSchema.required ?? []).includes("request")).map((t) => t.name);
    expect(declare.sort()).toEqual([...declaring].sort());

    const refused = await bare.callTool({ name: "create_rule", arguments: { product: "SHOP", area: "Rules", sentence: "Undeclared." } });
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.content)).toContain("request is missing or unknown: say asked, step, unasked. Nothing was changed.");
    expect((await bare.callTool({ name: "list_rules", arguments: { product: "SHOP" } })).structuredContent).toEqual({ rules: [] });
  });

  it("lists only the Rules that mention a text (RULARK-101 v1)", async () => {
    const client = await connect();
    const call = async (name: string, args: Record<string, unknown>) => data(await client.callTool({ name, arguments: args }));
    const create = async (area: string, args: Record<string, unknown>) => ((await call("create_rule", { product: "SHOP", area, ...args })) as { id: string }).id;
    const inSentence = await create("Checkout", { sentence: "A Refund takes 5 days." });
    const inExample = await create("Checkout", { sentence: "Payments are final.", examples: ["Given a refund, then it is listed."] });
    const inReason = await create("Stock", { sentence: "Returned items go back.", reason: "A refund frees the item." });
    await create("Stock", { sentence: "Stock is counted daily." });
    const inPending = await create("Stock", { sentence: "Damaged items are discarded." });
    await approvePending(db, inPending);
    await call("change_rule", { id: inPending, sentence: "Damaged items get a refund.", changeReason: "Customers asked." });

    const found = async (args: Record<string, unknown>) => ((await call("list_rules", { product: "SHOP", ...args })) as { rules: { id: string }[] }).rules.map((r) => r.id);
    expect(await found({ text: "refund" })).toEqual([inSentence, inExample, inReason, inPending]);
    expect(await found({ text: "refund", area: "Checkout" })).toEqual([inSentence, inExample]);
    expect(await found({ text: "voucher" })).toEqual([]);
  });

  it("questions, answers, sets aside and brings back a Rule", async () => {
    const client = await connect();
    const call = async (name: string, args: Record<string, unknown>) => data(await client.callTool({ name, arguments: args }));
    const { id } = (await call("create_rule", { product: "SHOP", area: "Rules", sentence: "Gift cards expire." })) as { id: string };

    const asked = (await call("question_version", { id, version: 1, reason: "After how long?" })) as { pending: { questions: { id: number }[] } };
    const question = asked.pending.questions[0]!.id;
    expect(await call("list_open_questions", { product: "SHOP" })).toEqual({
      questions: [{ id: question, reason: "After how long?", askedBy: "local user", askedVia: "asked", askedAt: expect.any(String), ruleId: id, area: "Rules", version: 1, url: `http://rulark.test/rules/${id}` }],
    });
    const answered = await call("answer_question", { id, question, answer: "One year" });
    expect(answered).toMatchObject({ pending: { questions: [{ reason: "After how long?", askedBy: "local user", answer: "One year", answeredBy: "local user" }] } });

    expect(await call("put_in_icebox", { id, reason: "Later" })).toMatchObject({ place: "icebox", note: "This Rule is in the icebox and was never approved. Do not build it." });
    expect(await call("list_rules", { product: "SHOP" })).toEqual({ rules: [] });
    expect(await call("list_rules", { product: "SHOP", place: "icebox" })).toMatchObject({ rules: [{ id, lastMove: { reason: "Later", movedBy: "local user" } }] });
    expect(await call("take_out_of_icebox", { id, reason: "Now" })).toMatchObject({ place: "active" });
    expect(await call("archive_rule", { id, reason: "Never" })).toMatchObject({ place: "archived" });
    expect(await call("unarchive_rule", { id, reason: "Again" })).toMatchObject({ place: "active", moves: [{}, {}, {}, { reason: "Again" }] });
  });

  it("archives several Rules in one call, or none of them, without their marks for refinement (RULARK-078 v1, RULARK-157 v3)", async () => {
    const client = await connect();
    const ids: string[] = [];
    for (const sentence of ["Refunds.", "Gift cards."]) ids.push((data(await client.callTool({ name: "create_rule", arguments: { product: "SHOP", area: "Rules", sentence } })) as { id: string }).id);
    await approvePending(db, ids[0]!);
    await client.callTool({ name: "set_refinement", arguments: { id: ids[0]!, marked: true } });

    const refused = await client.callTool({ name: "archive_rules", arguments: { ids: [...ids, "SHOP-99999"], reason: "We gave up" } });
    expect(refused).toMatchObject({ isError: true, content: [{ text: "SHOP-99999 does not exist." }] });
    expect(data(await client.callTool({ name: "archive_rules", arguments: { ids, reason: "We gave up" } }))).toEqual({
      archived: ids.map((id) => ({ id, url: `http://rulark.test/rules/${id}` })),
    });
    expect(data(await client.callTool({ name: "get_rule", arguments: { id: ids[0]! } }))).toMatchObject({ place: "archived", refinement: null, note: "This Rule is archived. Do not build it." });
  });

  it("lists, takes and releases a Delta", async () => {
    const client = await connect();
    const call = async (name: string, args: Record<string, unknown>) => data(await client.callTool({ name, arguments: args }));
    const { id } = (await call("create_rule", { product: "SHOP", area: "Rules", sentence: "Refunds." })) as { id: string };
    await approvePending(db, id);
    const untaken = { deltas: [expect.objectContaining({ ruleId: id, url: `http://rulark.test/rules/${id}`, fromVersion: null, toVersion: 1 })] };
    expect(await call("list_deltas", { product: "SHOP" })).toEqual(untaken);
    expect(await call("take_delta", { id, version: 1 })).toMatchObject({ status: "approved", takes: [{ takenBy: "local user" }] });
    expect(await call("list_deltas", { product: "SHOP" })).toEqual({ deltas: [] });
    await call("release_delta", { id, version: 1, reason: "Later" });
    expect(await call("list_deltas", { product: "SHOP" })).toEqual(untaken);
  });

  it("reads several Rules in one call, each with its approved and pending text (RULARK-234 v1)", async () => {
    const client = await connect();
    const call = async (name: string, args: Record<string, unknown>) => data(await client.callTool({ name, arguments: args }));
    const create = async (sentence: string) => ((await call("create_rule", { product: "SHOP", area: "Rules", sentence, examples: [`Given ${sentence}`] })) as { id: string }).id;
    const [changed, added] = [await create("Refunds."), await create("Returns.")];
    await approvePending(db, changed);
    await call("change_rule", { id: changed, sentence: "Partial refunds.", changeReason: "Asked for" });

    expect(await call("get_rules", { ids: [added, "shop-999", "SHOP-1x", "SHOP-99999999999", changed.toLowerCase()] })).toEqual({
      rules: [
        expect.objectContaining({ id: added, approved: null, pending: expect.objectContaining({ number: 1, sentence: "Returns.", examples: ["Given Returns."], reason: null }) }),
        expect.objectContaining({ id: changed, approved: expect.objectContaining({ number: 1, sentence: "Refunds." }), pending: expect.objectContaining({ number: 2, sentence: "Partial refunds.", changeReason: "Asked for" }) }),
      ],
      notFound: ["SHOP-999", "SHOP-1x", "SHOP-99999999999"],
      leftOut: [],
    });
    expect((await client.callTool({ name: "get_rules", arguments: { ids: [] } })).isError).toBe(true);
  });

  it("holds whole Rules up to a limit and names the ones left out (RULARK-236 v1)", async () => {
    const client = await connect();
    const create = async (sentence: string, length: number) =>
      (data(await client.callTool({ name: "create_rule", arguments: { product: "SHOP", area: "Rules", sentence, reason: "x".repeat(length) } })) as { id: string }).id;
    const ids = [await create("A.", 60_000), await create("B.", 30_000), await create("C.", 30_000)];
    const read = async (wanted: string[]) => {
      const { rules, leftOut } = data(await client.callTool({ name: "get_rules", arguments: { ids: wanted } })) as { rules: { id: string }[]; leftOut: string[] };
      return { read: rules.map((r) => r.id), leftOut };
    };

    expect(await read(ids)).toEqual({ read: [ids[0]], leftOut: [ids[1], ids[2]] });
    expect(await read([ids[1]!, ids[2]!])).toEqual({ read: [ids[1]], leftOut: [ids[2]] });
  });

  it("says of each version a pull request names or builds whether it is approved (RULARK-238 v1)", async () => {
    const client = await connect();
    const call = async (name: string, args: Record<string, unknown>) => data(await client.callTool({ name, arguments: args }));
    const create = async (sentence: string) => ((await call("create_rule", { product: "SHOP", area: "Rules", sentence })) as { id: string }).id;
    const [recorded, named] = [await create("Refunds."), await create("Returns.")];
    await approvePending(db, recorded);
    await call("take_delta", { id: recorded, version: 1 });
    const pullRequest = "https://github.com/acme/shop/pull/12";
    await call("record_pull_request", { id: recorded, version: 1, pullRequest });

    expect(await call("get_rules", { pullRequest: "https://github.com/Acme/Shop/pull/12/files", description: `Implements ${named} v1` })).toMatchObject({
      named: [
        { id: named, version: 1, approved: false },
        { id: recorded, version: 1, approved: true },
      ],
      rules: [{ id: named }, { id: recorded }],
    });
    expect(await call("get_rules", { pullRequest: "https://github.com/acme/shop/pull/13" })).toMatchObject({ named: [], rules: [] });
    await call("release_delta", { id: recorded, version: 1, reason: "Later" });
    expect(await call("get_rules", { pullRequest })).toMatchObject({ named: [], rules: [] });
  });

  it("marks Rules for refinement, lists only those, and removes the mark when the text changes (RULARK-126 v1, RULARK-128 v1, RULARK-129 v1)", async () => {
    const client = await connect();
    const call = async (name: string, args: object) => data(await client.callTool({ name, arguments: { ...args } }));
    const { id } = (await call("create_rule", { product: "SHOP", area: "Rules", sentence: "Refunds." })) as { id: string };
    await call("create_rule", { product: "SHOP", area: "Rules", sentence: "Gift cards." });
    const marked = async () => ((await call("list_rules", { product: "SHOP", markedForRefinement: true })) as { rules: { id: string }[] }).rules.map((r) => r.id);
    const mark = () => call("set_refinement", { id, marked: true });
    expect(await marked()).toEqual([]);

    expect(await mark()).toMatchObject({ status: "pending", refinement: { by: "local user", via: "asked" }, pending: { number: 1 } });
    expect(await marked()).toEqual([id]);
    expect(await call("set_refinement", { id, marked: false })).toMatchObject({ refinement: null });

    await mark();
    expect(await call("change_rule", { id, sentence: "Refunds are partial.", changeReason: "Partial ones exist." })).toMatchObject({ refinement: null, status: "pending" });

    // A call that leaves the text as it was does not remove the mark.
    await mark();
    expect(await call("change_rule", { id, changeReason: "Customers asked." })).toMatchObject({ refinement: { by: "local user" } });
  });

  it("sets the priority of a Rule, which its Delta then has, also after a change (RULARK-096 v1)", async () => {
    const client = await connect();
    const call = async (name: string, args: object) => data(await client.callTool({ name, arguments: { ...args } }));
    const { id } = (await call("create_rule", { product: "SHOP", area: "Rules", sentence: "Refunds." })) as { id: string };
    const delta = async () => ((await call("list_deltas", { product: "SHOP" })) as { deltas: object[] }).deltas;
    expect(await call("get_rule", { id })).toMatchObject({ priority: "normal" });

    expect(await call("set_priority", { id, priority: "high" })).toMatchObject({ priority: "high", status: "pending" });
    await approvePending(db, id);
    expect(await delta()).toMatchObject([{ toVersion: 1, priority: "high" }]);

    await call("take_delta", { id, version: 1 });
    await call("change_rule", { id, sentence: "Faster refunds.", changeReason: "Why" });
    await approvePending(db, id);
    expect(await delta()).toMatchObject([{ toVersion: 2, priority: "high" }]);

    expect(await call("set_priority", { id, priority: "low" })).toMatchObject({ priority: "low", status: "approved", pending: null, approved: { number: 2 } });
    expect(await call("list_rules", { product: "SHOP" })).toMatchObject({ rules: [{ id, priority: "low" }] });
  });

  it("lists the Deltas High first, then Normal, then Low, and lets an agent take any of them (RULARK-097 v1)", async () => {
    const client = await connect();
    const call = async (name: string, args: object) => data(await client.callTool({ name, arguments: { ...args } }));
    const created: string[] = [];
    for (const priority of ["low", "normal", "high", "normal"]) {
      const { id } = (await call("create_rule", { product: "SHOP", area: "Rules", sentence: `Rule ${created.length}.` })) as { id: string };
      await call("set_priority", { id, priority });
      await approvePending(db, id);
      created.push(id);
    }
    const [low, normal, high, laterNormal] = created;

    const { deltas } = (await call("list_deltas", { product: "SHOP" })) as { deltas: { ruleId: string; priority: string }[] };
    expect(deltas.map((d) => [d.ruleId, d.priority])).toEqual([[high, "high"], [normal, "normal"], [laterNormal, "normal"], [low, "low"]]);
    expect(await call("take_delta", { id: normal, version: 1 })).toMatchObject({ takes: [{ toVersion: 1 }] });
  });

  it("asks for the reason when a call leaves it out", async () => {
    const client = await connect();
    const { id } = data(await client.callTool({ name: "create_rule", arguments: { product: "SHOP", area: "Rules", sentence: "Refunds." } })) as { id: string };
    const calls: [string, object][] = [
      ["withdraw_pending_change", {}],
      ["question_version", { version: 1 }],
      ["archive_rule", {}],
      ["release_delta", { version: 1 }],
    ];
    for (const [name, args] of calls) {
      const refused = await client.callTool({ name, arguments: { id, ...args } });
      expect(refused.isError).toBe(true);
      expect(JSON.stringify(refused.content)).toContain("reason is missing: ");
    }
  });

  it("returns the same Rule when create_rule is retried with the same idempotency key", async () => {
    const client = await connect();
    const args = { product: "SHOP", area: "Rules", sentence: "Retries create one Rule.", idempotencyKey: "retry-1" };
    const first = data(await client.callTool({ name: "create_rule", arguments: args }));
    expect(data(await client.callTool({ name: "create_rule", arguments: args }))).toEqual(first);

    const duplicate = await client.callTool({ name: "create_rule", arguments: { product: "SHOP", area: "Rules", sentence: "Retries create one Rule." } });
    expect(duplicate.isError).toBe(true);
    expect(JSON.stringify(duplicate.content)).toContain(`${first.id} in Area Rules already has this sentence`);
  });

  it("returns clear errors for blank input and unknown ids", async () => {
    const client = await connect();
    const blank = await client.callTool({ name: "create_rule", arguments: { product: "SHOP", area: "Rules", sentence: " " } });
    expect(blank.isError).toBe(true);
    expect(JSON.stringify(blank.content)).toMatch(/sentence must not be blank/);

    const unknown = await client.callTool({ name: "get_rule", arguments: { id: "SHOP-999999" } });
    expect(unknown.isError).toBe(true);
    expect(JSON.stringify(unknown.content)).toMatch(/SHOP-999999 does not exist/);
  });

  it("reports an unexpected fault to the caller as an error and logs it once (OBSERVABILITY.md §6)", async () => {
    const closed = new pg.Client(clientConfig());
    await closed.connect();
    await closed.end();
    const logs: { event: string; fields: Record<string, unknown> }[] = [];
    const client = await connect({ app: { db: createDb(closed), log: (event, fields) => logs.push({ event, fields }) } });

    const result = await client.callTool({ name: "create_rule", arguments: { product: "SHOP", area: "Rules", sentence: "Private wording." } });

    expect(result.isError).toBe(true);
    expect(JSON.stringify(result.content)).toMatch(/create_rule failed because of a server error/);
    expect(logs).toEqual([
      { event: "mcp.tool_failed", fields: { tool: "create_rule", ruleId: undefined, error: expect.objectContaining({ stack: expect.any(String) }) } },
    ]);
    expect(JSON.stringify(logs)).not.toMatch(/Private wording/);
  });

  it("keeps a failed query's parameters, which can be Rule text, out of the log (OBSERVABILITY.md §4)", () => {
    const error = new DrizzleQueryError("insert into rule_versions values ($1)", ["Private wording."], new Error("duplicate key"));
    expect(describeError(error)).toEqual({ message: "duplicate key", stack: expect.not.stringMatching(/Private wording/) });
  });
});
