import { withdrawalLimits } from "../db/space-schema";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { InvalidProduct } from "../core/products";
import { MissingRole } from "../core/roles";
import { readRuleBatch } from "../core/rule-batch";
import { InvalidRule, type MoveKind, type Origin, origins, places, prefixOf, priorities, requests, type Rule, RuleNotFound, ruleStatuses, type RuleVersion } from "../core/rules";
import { NoSpace } from "../core/no-space";
import type { Reach } from "../core/spaces";
import { withdrawalOutcomes } from "../db/space-schema";
import { describeError, type Log } from "../log";
import { repositorySetup } from "./repository-setup";
import { readFilter, withQuery } from "../web/rule-index";

const viaField = z
  .enum(origins)
  .nullable()
  .describe("web: the person, in the web app. asked, step or unasked: their agent, with what it declared as request. null: not recorded.");

// Required in every tool that changes something about a Rule (RULARK-103).
const requestField = z
  .enum(requests, { error: `request is missing or unknown: say ${requests.join(", ")}. Nothing was changed.` })
  .describe(
    "Why you are doing this, as you will be shown to have declared it. asked: a message of the person asked for this very action. " +
      "step: you chose it to do something the person asked for. unasked: nothing the person asked for needed it.",
  );

const askedShape = z.object({
  id: z.number().describe("The question's id, which answer_question takes as question."),
  reason: z.string().describe("The text of the question."),
  askedBy: z.string(),
  askedVia: viaField,
  askedAt: z.string(),
});

const versionShape = z.object({
  number: z.number(),
  sentence: z.string(),
  examples: z.array(z.string()),
  reason: z.string().nullable(),
  createdAt: z.string().describe("When this version was first proposed."),
  createdBy: z.string().nullable().describe("Who wrote the text it has now."),
  createdVia: viaField,
  approvedAt: z.string().nullable(),
  approvedBy: z.string().nullable(),
  changeReason: z.string().nullable().describe("Why this version changes the approved one before it."),
  withdrawnAt: z.string().nullable(),
  withdrawnBy: z.string().nullable(),
  withdrawnVia: viaField,
  withdrawnReason: z.string().nullable(),
  replacedAt: z.string().nullable(),
  approvalWithdrawals: z
    .array(
      z.object({
        approvedAt: z.string(),
        approvedBy: z.string(),
        withdrawnAt: z.string(),
        withdrawnBy: z.string(),
        reason: z.string(),
        outcome: z.enum(withdrawalOutcomes).nullable(),
      }),
    )
    .describe("Each time a person took back an approval of this version, oldest first. approvedAt and approvedBy above are null while it is not approved."),
  questions: z
    .array(
      askedShape.extend({
        answer: z.string().nullable(),
        answeredBy: z.string().nullable(),
        answeredVia: viaField,
        answeredAt: z.string().nullable(),
      }),
    )
    .describe("Doubts people recorded about this version; a question with answer null is open."),
});

const moveShape = z.object({ to: z.enum(places), reason: z.string(), movedBy: z.string(), movedVia: viaField, movedAt: z.string() });

const placeField = z.enum(places).describe("active, or set aside in the icebox or the archive, where a Rule can only be read or moved.");

const priorityField = z.enum(priorities).describe("How soon the Rule should be built, set by a person: high comes before normal, and normal before low.");

const urlField = z.string().describe("The Rule's page in the Rulark web app, where a person reviews and approves it.");

const markShape = z
  .object({
    version: z.number(),
    url: z.string().describe("The page on GitHub that proves it."),
    outdated: z.boolean().describe("True when a newer version is approved."),
    approvalWithdrawn: z.boolean().describe("True when a person withdrew the approval of this version."),
  })
  .nullable();

const marksField = z
  .object({
    merged: markShape.describe("A pull request that implements this version is merged into main."),
    deployed: markShape.describe("That code is in the latest successful production deployment."),
    tested: markShape.describe("Every test that names this version passed in the latest CI run on main."),
  })
  .describe("The newest version each mark holds for, or null without proof. The three are independent of each other.");

const productShape = z.object({ name: z.string(), prefix: z.string().describe("Starts the id of each Rule of the product, as SHOP in SHOP-001.") });

const productWithRepositoryShape = productShape.extend({
  restricted: z.boolean().describe("Only the people included in the product, and whoever administers the whole space, see it."),
  withdrawUntil: z.enum(withdrawalLimits).describe("Until when an approval of a version of the product can be withdrawn: until someone takes it to build, until it is Merged, or always."),
  repository: z
    .object({ name: z.string().describe("owner/name on GitHub."), connectedBy: z.string(), connectedAt: z.string() })
    .nullable()
    .describe("The GitHub repository whose CI sends the marks of the product's Rules, or null without one."),
});

const ruleShape = z.object({
  id: z.string(),
  product: productShape,
  area: z.string(),
  priority: priorityField,
  priorityBy: z.string().nullable(),
  priorityVia: viaField,
  refinement: z.object({ by: z.string(), via: viaField }).nullable().describe("Who marked the Rule for refinement; null while it is not marked."),
  url: urlField,
  status: z.enum(ruleStatuses),
  place: placeField,
  approved: versionShape.nullable(),
  pending: versionShape.nullable(),
  wasApproved: z.boolean().describe("True once any version was approved, also when every approval is withdrawn now."),
  marks: marksField,
  moves: z.array(moveShape).describe("Every time the Rule was set aside or brought back, oldest first."),
  takes: z
    .array(
      z.object({
        fromVersion: z.number().nullable(),
        toVersion: z.number(),
        takenBy: z.string(),
        takenVia: viaField,
        takenAt: z.string(),
        releasedBy: z.string().nullable(),
        releasedVia: viaField,
        releasedAt: z.string().nullable(),
        releaseReason: z.string().nullable(),
        pullRequest: z.string().nullable().describe("The pull request that builds the Delta, once recorded."),
        pullRequestBy: z.string().nullable(),
        pullRequestVia: viaField,
      }),
    )
    .describe("Who took each Delta of the Rule, oldest first; releasedBy null means that person still holds it."),
  note: z.string().optional().describe("Present when the Rule is set aside, or when an approved version is in effect and a pending one waits for approval."),
});

const deltaShape = z.object({
  ruleId: z.string(),
  area: z.string(),
  priority: priorityField,
  url: urlField,
  fromVersion: z.number().nullable().describe("The last version someone took; null when nobody took any, so the whole Rule is new to build."),
  toVersion: z.number().describe("The latest approved version, the one to build."),
  target: versionShape.describe("The full text of toVersion."),
  changes: z
    .object({
      sentence: z.object({ from: z.string(), to: z.string() }).nullable(),
      examples: z.object({ from: z.array(z.string()), to: z.array(z.string()) }).nullable(),
      reason: z.object({ from: z.string().nullable(), to: z.string().nullable() }).nullable(),
    })
    .nullable()
    .describe("What changed since fromVersion, null where a field did not; null as a whole when the Delta starts from nothing."),
  changeReasons: z.array(z.object({ version: z.number(), reason: z.string() })).describe("Why the Rule changed, for each version the Delta covers."),
});

// Agents must not mistake a pending version, or a Rule set aside, for the rule in effect.
function withNote<T extends Pick<Rule, "place" | "wasApproved"> & { approved: { number: number } | null; pending: { number: number } | null }>(rule: T): T & { note?: string } {
  if (rule.place !== "active") {
    return { ...rule, note: `This Rule is ${rule.place === "icebox" ? "in the icebox" : "archived"}${rule.approved ? "" : rule.wasApproved ? " and has no approved version" : " and was never approved"}. Do not build it.` };
  }
  if (!rule.approved || !rule.pending) return rule;
  return {
    ...rule,
    note: `v${rule.approved.number} is approved and in effect. v${rule.pending.number} is pending until a person approves it in the Rulark web app.`,
  };
}

const versionTextShape = z.object({
  number: z.number(),
  sentence: z.string(),
  examples: z.array(z.string()),
  reason: z.string().nullable(),
  changeReason: z.string().nullable().describe("Why this version changes the approved one before it."),
});

const batchRuleShape = z.object({
  id: z.string(),
  area: z.string(),
  status: z.enum(ruleStatuses),
  place: placeField,
  approved: versionTextShape.nullable(),
  pending: versionTextShape.nullable().describe("Beside an approved version, a change to it that waits; alone, a Rule that is not approved."),
  url: urlField,
  note: ruleShape.shape.note,
});

// The characters of Rules that one answer of get_rules holds, about 15,000 tokens: agents refuse a tool result over 25,000.
const BATCH_LIMIT = 50_000;

function versionText(version: RuleVersion | null) {
  if (!version) return null;
  const { number, sentence, examples, reason, changeReason } = version;
  return { number, sentence, examples, reason, changeReason };
}

// Whole Rules in the order given, as many as fit, and always the first one.
function upToLimit<T extends { id: string }>(all: T[]): { rules: T[]; leftOut: string[] } {
  let size = 0;
  const over = all.findIndex((rule, i) => (size += JSON.stringify(rule).length) > BATCH_LIMIT && i > 0);
  const rules = over === -1 ? all : all.slice(0, over);
  return { rules, leftOut: all.slice(rules.length).map((r) => r.id) };
}

const summaryShape = z.object({
  id: z.string(),
  area: z.string(),
  sentence: z.string(),
  status: z.enum(ruleStatuses),
  place: placeField,
  priority: priorityField,
  markedForRefinement: z.boolean(),
  marks: marksField,
  lastMove: moveShape.nullable().describe("The latest time the Rule was set aside or brought back, with who and why."),
  url: urlField,
});

const idField = z.string().describe("The Rule id, e.g. SHOP-042.");

// Optional in the schema, so that a call without it reaches the core, which answers with the products to choose from.
const productField = z.string().optional().describe("Required: the prefix of the product, e.g. SHOP, from list_products. If you cannot tell which product, ask the person.");

const nameField = z.string().describe("The name of the product, e.g. Bookshop.");
const prefixField = z.string().describe("2 to 10 letters, e.g. SHOP. No other product may have it or have had it.");

// A call without the text says what to send, instead of only that a string was expected.
const requiredText = (error: string) => z.string({ error });

type ToolResult = { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };

// For the tools that only read: an agent's app may run them without asking the person, so no other tool has it (RULARK-202).
const readOnly = { readOnlyHint: true };

// reachAs: the spaces of the person signed in to this MCP session, who signs what the agent does, with what the agent declared.
// webOrigin: the origin of this Rulark's web app, which each url opens.
export function createMcpServer({ reachAs, log, webOrigin }: { reachAs: (via: Origin) => Reach; log: Log; webOrigin: string }): McpServer {
  const server = new McpServer({ name: "rulark", version: "0.0.0" });
  // For reading, and for the products: neither records an action on a Rule, so what this passes is stored nowhere. A tool that
  // changes something about a Rule takes atRule or reachAs with the request it declared.
  const reach = reachAs("unasked");
  // The space that has the Rule, to act on it.
  const atRule = (id: string, request: Origin) => reachAs(request).at(prefixOf(id));
  const ruleUrl = (id: string) => `${webOrigin}/rules/${id}`;
  const withUrl = <T extends { id: string }>(rule: T): T & { url: string } => ({ ...rule, url: ruleUrl(rule.id) });

  // Domain errors go back to the caller as is; any other fault is logged once here and reaches the caller as a
  // generic error, so database details reach only the log.
  async function respond(
    tool: string,
    ruleId: string | undefined,
    run: () => Promise<object>,
  ): Promise<ToolResult> {
    try {
      // JSON round-trip turns dates into ISO strings, matching the declared output schemas.
      const text = JSON.stringify(await run());
      return { content: [{ type: "text", text }], structuredContent: JSON.parse(text) as Record<string, unknown> };
    } catch (error) {
      if (error instanceof InvalidRule || error instanceof RuleNotFound || error instanceof InvalidProduct || error instanceof NoSpace || error instanceof MissingRole) {
        return { content: [{ type: "text", text: error.message }], isError: true };
      }
      log("mcp.tool_failed", { tool, ruleId, error: describeError(error) });
      return { content: [{ type: "text", text: `${tool} failed because of a server error. The server log has the details.` }], isError: true };
    }
  }

  server.registerTool(
    "list_products",
    {
      annotations: readOnly,
      description: "List the products of this Rulark, each with the prefix that starts the ids of its Rules and the GitHub repository connected to it.",
      inputSchema: z.object({}),
      outputSchema: z.object({ products: z.array(productWithRepositoryShape) }),
    },
    () => respond("list_products", undefined, async () => ({ products: await reach.own((space) => space.listProducts()) })),
  );

  server.registerTool(
    "get_repository_setup",
    {
      annotations: readOnly,
      description:
        "Call this when the person asks to set up a repository for Rulark, to update that setup, or to remove Rulark from a repository. " +
        "Returns the block for the repository's AGENTS.md and how to write it.",
      inputSchema: z.object({ products: z.array(z.string()).min(1).describe("The prefixes of the products the repository is for, from list_products. When the repository has a block, include every product it names. If you cannot tell which, ask the person.") }),
      outputSchema: z.object({ block: z.string(), instructions: z.string() }),
    },
    ({ products }) =>
      respond("get_repository_setup", undefined, async () => {
        const named = await Promise.all(products.map((prefix) => reach.at(prefix)((space) => space.findProduct(prefix))));
        return repositorySetup(named, `${webOrigin}/mcp`);
      }),
  );

  server.registerTool(
    "register_product",
    {
      description:
        "Register a product, so that people and agents can write its Rules. Do it only when the person asked, with the prefix they chose: " +
        "once the product has a Rule, the prefix cannot change.",
      inputSchema: z.object({
        name: nameField,
        prefix: prefixField,
        restricted: z.boolean().optional().describe("true to show the product only to the people included in it and to whoever administers the whole space. Only the web app can change it later."),
      }),
      outputSchema: productShape,
    },
    (input) => respond("register_product", undefined, () => reach.own((space) => space.registerProduct(input))),
  );

  server.registerTool(
    "change_product",
    {
      description: "Change the name of a product, or correct its prefix while it has no Rule. Fields left out keep their value.",
      inputSchema: z.object({
        product: productField,
        name: nameField.optional(),
        prefix: prefixField.optional(),
      }),
      outputSchema: productShape,
    },
    ({ product, ...change }) => respond("change_product", undefined, () => reach.at(product)((space) => space.changeProduct(product, change))),
  );

  server.registerTool(
    "connect_repository",
    {
      description:
        "Connect a GitHub repository to a product, in place of the one it had, so the marks of the product's Rules come from that repository. Do it only when the person asked. " +
        "The repository's own workflow also has to send its status to this Rulark and name this product: https://github.com/BetoFrega/rulark#connecting-a-repository",
      inputSchema: z.object({ product: productField, repository: z.string().describe("owner/name on GitHub, e.g. acme/shop. Several products can have the same one.") }),
      outputSchema: productWithRepositoryShape,
    },
    ({ product, repository }) => respond("connect_repository", undefined, () => reach.at(product)((space) => space.connectRepository(product, repository))),
  );

  server.registerTool(
    "disconnect_repository",
    {
      description: "Leave a product without a repository. Its Rules then show no marks. Do it only when the person asked.",
      inputSchema: z.object({ product: productField }),
      outputSchema: productWithRepositoryShape,
    },
    ({ product }) => respond("disconnect_repository", undefined, () => reach.at(product)((space) => space.disconnectRepository(product))),
  );

  server.registerTool(
    "create_rule",
    {
      description:
        "Create a Rule: one sentence about how the product behaves, checkable as 'the product does this or not'. " +
        "The first version is pending until a person reviews it in the Rulark web app. " +
        "A sentence that another Rule in the same Area already has is refused, with that Rule's id.",
      inputSchema: z.object({
        product: productField,
        request: requestField,
        area: z.string().describe("Part of the product the rule belongs to, e.g. 'Checkout'."),
        sentence: z.string().describe("The behavior, in one sentence."),
        examples: z
          .array(z.string())
          .optional()
          .describe("Optional examples in free text, written as Given / When / Then."),
        reason: z.string().optional().describe("Optional: why the rule exists."),
        idempotencyKey: z
          .string()
          .optional()
          .describe("Optional: a unique string for this creation. Retrying with the same key and content returns the Rule already created; reusing it for other content is refused."),
      }),
      outputSchema: ruleShape,
    },
    ({ request, ...input }) => respond("create_rule", undefined, async () => withUrl(withNote(await reachAs(request).at(input.product)((space) => space.createRule(input))))),
  );

  server.registerTool(
    "change_rule",
    {
      description:
        "Change a Rule's sentence, examples or reason. Fields left out keep their current value. " +
        "On an approved Rule this creates a pending version; readers keep the approved version until a person " +
        "approves the change in the Rulark web app. Changing a Rule that already has a pending version replaces it; " +
        "a pending version someone questioned or once approved stays in the history. A Rule in the icebox or archived cannot be changed.",
      inputSchema: z.object({
        id: idField,
        request: requestField,
        sentence: z.string().optional().describe("The new sentence."),
        examples: z.array(z.string()).optional().describe("The full new list of examples; an empty list removes them all."),
        reason: z.string().nullable().optional().describe("The new reason why the Rule exists; null removes it."),
        changeReason: z
          .string()
          .optional()
          .describe("The reason for the change: why the behavior changes now. Required on an approved Rule; the person who approves and whoever builds the change read it."),
      }),
      outputSchema: ruleShape,
    },
    ({ id, request, ...change }) => respond("change_rule", id, async () => withUrl(withNote(await atRule(id, request)((space) => space.changeRule(id, change))))),
  );

  server.registerTool(
    "withdraw_pending_change",
    {
      description:
        "Withdraw the pending change of an approved Rule, for example when the person no longer wants it. " +
        "The approved version stays in effect, and the withdrawn version stays in the Rule's history. " +
        "A Rule that was never approved cannot be withdrawn; change it, archive it or put it in the icebox instead.",
      inputSchema: z.object({ id: idField, request: requestField, reason: requiredText("reason is missing: say why the change is withdrawn.").describe("Why the change is withdrawn.") }),
      outputSchema: ruleShape,
    },
    ({ id, request, reason }) => respond("withdraw_pending_change", id, async () => withUrl(await atRule(id, request)((space) => space.withdrawPending(id, { reason })))),
  );

  server.registerTool(
    "question_version",
    {
      description:
        "Record a doubt about the pending version of a Rule or its approved one, where the people who approve and build it will see it. " +
        "The version keeps its status and can hold several questions.",
      inputSchema: z.object({
        id: idField,
        request: requestField,
        version: z.number().int().describe("The number of the pending or approved version."),
        reason: requiredText("reason is missing: write the question.").describe("The question, e.g. 'Does this cover partial refunds?'"),
      }),
      outputSchema: ruleShape,
    },
    ({ id, request, version, reason }) => respond("question_version", id, async () => withUrl(withNote(await atRule(id, request)((space) => space.askQuestion(id, { version, reason }))))),
  );

  server.registerTool(
    "answer_question",
    {
      description:
        "Answer an open question on a version, for example when the person decides to keep the wording. " +
        "When the answer is a new wording, use change_rule: the questioned version stays in the history.",
      inputSchema: z.object({
        id: idField,
        request: requestField,
        question: z.number().int().describe("The question's id, from list_open_questions or get_rule."),
        answer: requiredText("answer is missing: write the answer."),
      }),
      outputSchema: ruleShape,
    },
    ({ id, request, question, answer }) => respond("answer_question", id, async () => withUrl(withNote(await atRule(id, request)((space) => space.answerQuestion(id, { question, answer }))))),
  );

  server.registerTool(
    "set_priority",
    {
      description:
        "Set how soon a Rule should be built. Do it only when the person asked. The Rule's versions stay as they are, so nothing waits for a new approval, " +
        "and the Rule keeps the priority until someone sets another. A Rule in the icebox or archived is refused.",
      inputSchema: z.object({ id: idField, request: requestField, priority: z.enum(priorities).describe("A Rule nobody prioritized is normal.") }),
      outputSchema: ruleShape,
    },
    ({ id, request, priority }) => respond("set_priority", id, async () => withUrl(withNote(await atRule(id, request)((space) => space.setPriority(id, priority))))),
  );

  server.registerTool(
    "set_refinement",
    {
      description:
        "Mark a Rule for refinement, when it needs another look and the question is not yet known, or remove the mark. The Rule's versions and status stay as they are. " +
        "A marked Rule cannot be approved. Changing the Rule's text, archiving it or putting it in the icebox removes the mark by itself. A Rule in the icebox or archived is refused.",
      inputSchema: z.object({ id: idField, request: requestField, marked: z.boolean().describe("true marks the Rule; false removes the mark.") }),
      outputSchema: ruleShape,
    },
    ({ id, request, marked }) => respond("set_refinement", id, async () => withUrl(withNote(await atRule(id, request)((space) => space.setRefinement(id, marked))))),
  );

  const moveTools: [name: string, kind: MoveKind, description: string][] = [
    [
      "archive_rule",
      "archive",
      "Archive a Rule the person has given up on, because the product will not do it or does not need it, from the active Rules or the icebox. It can be unarchived, so a Rule given up on does not need the icebox to be recoverable. " +
        "Not for later: never archive a Rule they are only postponing, even when they say \"archive\" and also that they may come back to it; one never approved goes to put_in_icebox. " +
        "Being told just to archive it is enough to archive it. When you cannot tell whether they are giving it up or postponing it, ask before moving it. " +
        "An approved Rule leaves the Deltas to build; it is refused when a version is Merged or someone holds its Delta.",
    ],
    ["unarchive_rule", "unarchive", "Bring an archived Rule back to the active Rules as it was, pending or approved, with the same versions and questions and no mark for refinement. An approved one is in effect again."],
    [
      "put_in_icebox",
      "put_in_icebox",
      "Put a Rule that was never approved in the icebox, to come back to it later: the person may still want it, only not now. " +
        "It is not a milder archive: a Rule they have given up on goes to archive_rule. When you cannot tell whether they are postponing it or giving it up, ask before moving it. " +
        "An approved Rule cannot go there, and postponing it is no reason to archive it.",
    ],
    ["take_out_of_icebox", "take_out_of_icebox", "Bring a Rule in the icebox back to the active Rules, pending, with the same version and questions and no mark for refinement."],
  ];
  for (const [name, kind, description] of moveTools) {
    server.registerTool(
      name,
      { description, inputSchema: z.object({ id: idField, request: requestField, reason: requiredText("reason is missing: say why the Rule moves.").describe("Why the Rule moves.") }), outputSchema: ruleShape },
      ({ id, request, reason }) => respond(name, id, async () => withUrl(withNote(await atRule(id, request)((space) => space.moveRule(id, kind, reason))))),
    );
  }

  server.registerTool(
    "archive_rules",
    {
      description:
        "Archive several Rules at once with one reason, for example when the person gives up on a feature. " +
        "If any of them cannot be archived, none is, and the error names each one that cannot and why. See archive_rule for which Rules can be archived: never one the person is only postponing.",
      inputSchema: z.object({
        ids: z.array(z.string()).describe("The Rule ids, e.g. SHOP-042."),
        request: requestField,
        reason: requiredText("reason is missing: say why the Rules are archived.").describe("Why the Rules are archived."),
      }),
      outputSchema: z.object({ archived: z.array(z.object({ id: z.string(), url: urlField })) }),
    },
    ({ ids, request, reason }) => respond("archive_rules", ids.join(", "), async () => ({ archived: (await atRule(ids[0] ?? "", request)((space) => space.archiveRules(ids, reason))).map((id) => withUrl({ id })) })),
  );

  server.registerTool(
    "list_deltas",
    {
      annotations: readOnly,
      description:
        "List the Deltas of a product that nobody has taken: the approved changes that still lack someone to build them, most urgent first. " +
        "Each Rule has at most one, up to its latest approved version. Take one with take_delta before you build it.",
      inputSchema: z.object({ product: productField }),
      outputSchema: z.object({ deltas: z.array(deltaShape) }),
    },
    ({ product }) => respond("list_deltas", undefined, async () => ({ deltas: (await reach.at(product)((space) => space.listUntakenDeltas(product))).map((d) => ({ ...d, url: ruleUrl(d.ruleId) })) })),
  );

  server.registerTool(
    "take_delta",
    {
      description:
        "Record that you are building a Delta, so nobody else builds it too. It shows the GitHub login you are signed in with. " +
        "Taking a Delta someone holds is refused, with who took it. The Rule keeps its status.",
      inputSchema: z.object({ id: idField, request: requestField, version: z.number().int().describe("The Delta's toVersion, from list_deltas.") }),
      outputSchema: ruleShape,
    },
    ({ id, request, version }) => respond("take_delta", id, async () => withUrl(withNote(await atRule(id, request)((space) => space.takeDelta(id, version))))),
  );

  server.registerTool(
    "record_pull_request",
    {
      description:
        "Record the pull request that builds a taken Delta. The Delta's version shows as Merged once GitHub reports that pull request as merged into main. " +
        "Recording another one for the same Delta replaces it.",
      inputSchema: z.object({
        id: idField,
        version: z.number().int().describe("The toVersion of the taken Delta, from the takes of get_rule."),
        request: requestField,
        pullRequest: z.string().describe("Its address, e.g. https://github.com/owner/name/pull/12."),
      }),
      outputSchema: ruleShape,
    },
    ({ id, request, version, pullRequest }) => respond("record_pull_request", id, async () => withUrl(withNote(await atRule(id, request)((space) => space.recordPullRequest(id, { version, pullRequest }))))),
  );

  server.registerTool(
    "release_delta",
    {
      description:
        "Release a taken Delta that its taker will not finish, whoever took it. It goes back to the Deltas nobody took, " +
        "and the Rule's page shows who released it and why. Do not release a Delta that is built.",
      inputSchema: z.object({
        id: idField,
        request: requestField,
        version: z.number().int().describe("The toVersion of the taken Delta, from the takes of get_rule."),
        reason: requiredText("reason is missing: say why the Delta is released.").describe("Why the Delta is released."),
      }),
      outputSchema: ruleShape,
    },
    ({ id, request, version, reason }) => respond("release_delta", id, async () => withUrl(withNote(await atRule(id, request)((space) => space.releaseDelta(id, { version, reason }))))),
  );

  server.registerTool(
    "get_rule",
    {
      annotations: readOnly,
      description:
        "Read a Rule by id (e.g. SHOP-042), of any product. Returns the approved version and, when one exists, the pending version, each with its questions; " +
        "whether it is merged, deployed and tested; where the Rule is and how it got there; and who took its Deltas. The Rule's page has the earlier versions and their questions.",
      inputSchema: z.object({ id: z.string() }),
      outputSchema: ruleShape,
    },
    ({ id }) => respond("get_rule", id, async () => withUrl(withNote(await reach.at(prefixOf(id))((space) => space.getRule(id))))),
  );

  server.registerTool(
    "get_rules",
    {
      annotations: readOnly,
      description:
        "Read several Rules in one call, each with the sentence, examples and reason of its approved and pending versions: use it instead of one get_rule per Rule. " +
        "Give their ids, or a pull request: its address finds the versions an agent recorded it as building, its description the ones on its Implements lines, " +
        "and named then says of each version whether a person approved it. get_rule has what this leaves out: questions, marks, takes and history.",
      inputSchema: z.object({
        ids: z.array(z.string()).optional().describe("Rule ids, e.g. SHOP-042."),
        pullRequest: z.string().optional().describe("The address of a pull request, e.g. https://github.com/owner/name/pull/12."),
        description: z.string().optional().describe("The description of the pull request, as GitHub has it."),
      }),
      outputSchema: z.object({
        named: z
          .array(z.object({ id: z.string(), version: z.number().nullable().describe("null when the description names no version."), approved: z.boolean() }))
          .optional()
          .describe("Present for a pull request: each Rule version it names or builds. Complete, also when Rules are left out."),
        rules: z.array(batchRuleShape),
        notFound: z.array(z.string()).describe("Ids of no Rule that you can read."),
        leftOut: z.array(z.string()).describe("Ids of the Rules that did not fit in this answer. Call again with them."),
      }),
    },
    (input) =>
      respond("get_rules", input.ids?.join(", ") ?? input.pullRequest, async () => {
        const { records, named, notFound } = await readRuleBatch(reach, input);
        const all = records.map(({ rule }) => {
          const { id, area, status, place, approved, pending, note } = withNote(rule);
          return { id, area, status, place, approved: versionText(approved), pending: versionText(pending), url: ruleUrl(id), note };
        });
        return { ...(named && { named }), ...upToLimit(all), notFound };
      }),
  );

  server.registerTool(
    "list_open_questions",
    {
      annotations: readOnly,
      description:
        "List the questions nobody answered on the active Rules of a product, each with the Rule and the version it is on, pending or approved. " +
        "Answer one with answer_question, or with change_rule when the answer is a new wording.",
      inputSchema: z.object({ product: productField }),
      outputSchema: z.object({ questions: z.array(askedShape.extend({ ruleId: z.string(), area: z.string(), version: z.number(), url: urlField })) }),
    },
    ({ product }) =>
      respond("list_open_questions", undefined, async () => ({ questions: (await reach.at(product)((space) => space.listOpenQuestions(product))).map((q) => ({ ...q, url: ruleUrl(q.ruleId) })) })),
  );

  server.registerTool(
    "list_areas",
    {
      annotations: readOnly,
      description: "List the Areas of a product that have Rules, each with the address of its Rules in the web app.",
      inputSchema: z.object({ product: productField }),
      outputSchema: z.object({ areas: z.array(z.object({ name: z.string(), url: z.string().describe("The list of the Area's Rules in the Rulark web app.") })) }),
    },
    ({ product }) =>
      respond("list_areas", undefined, async () => {
        const names = await reach.at(product)((space) => space.listAreas(product));
        return { areas: names.map((name) => ({ name, url: webOrigin + withQuery("/", readFilter({ product, area: name })) })) };
      }),
  );

  server.registerTool(
    "list_rules",
    {
      annotations: readOnly,
      description: "List the Rules of a product with the sentence in effect (the latest approved one, or the pending one for a Rule with no approved version) and their status, with whether each is merged, deployed and tested, optionally only one Area, only the Rules that mention a text, or only the ones marked for refinement. Lists the active Rules unless place asks for the icebox or the archived ones.",
      inputSchema: z.object({ product: productField, area: z.string().optional(), place: z.enum(places).optional().describe("Defaults to active."), text: z.string().optional().describe("Only the Rules with this text in their id, Area, or the sentence, reason or examples of the pending or approved version, whatever the case. The search of the web app."), markedForRefinement: z.boolean().optional().describe("true: only the Rules marked for refinement.") }),
      outputSchema: z.object({ rules: z.array(summaryShape) }),
    },
    ({ product, area, place, text, markedForRefinement }) => respond("list_rules", undefined, async () => ({ rules: (await reach.at(product)((space) => space.listRules({ product, area, place, text, markedForRefinement }))).map(withUrl) })),
  );

  return server;
}
