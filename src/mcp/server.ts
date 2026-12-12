import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { changeRule, createRule, getRule, InvalidRule, listAreas, listRules, type Rule, RuleNotFound, ruleStatuses, withdrawPending } from "../core/rules";
import type { Db } from "../db/client";
import { describeError, type Log } from "../log";

const versionShape = z
  .object({
    number: z.number(),
    sentence: z.string(),
    examples: z.array(z.string()),
    reason: z.string().nullable(),
    approvedAt: z.string().nullable(),
    approvedBy: z.string().nullable(),
    withdrawnAt: z.string().nullable(),
  })
  .nullable();

const urlField = z.string().describe("The Rule's page in the Rulark web app, where a person reviews and approves it.");

const ruleShape = z.object({
  id: z.string(),
  area: z.string(),
  url: urlField,
  status: z.enum(ruleStatuses),
  approved: versionShape,
  pending: versionShape,
  note: z.string().optional().describe("Present when an approved version is in effect and a pending one waits for approval."),
});

// Agents must not mistake a pending version for the rule in effect.
function withNote(rule: Rule): Rule & { note?: string } {
  if (!rule.approved || !rule.pending) return rule;
  return {
    ...rule,
    note: `v${rule.approved.number} is approved and in effect. v${rule.pending.number} is pending until a person approves it in the Rulark web app.`,
  };
}

const summaryShape = z.object({
  id: z.string(),
  area: z.string(),
  sentence: z.string(),
  status: z.enum(ruleStatuses),
  url: urlField,
});

type ToolResult = { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };

// webOrigin: the origin of the Rulark the agent called, so each url opens that Rulark's web app.
export function createMcpServer({ db, log, webOrigin }: { db: Db; log: Log; webOrigin: string }): McpServer {
  const server = new McpServer({ name: "rulark", version: "0.0.0" });
  const withUrl = <T extends { id: string }>(rule: T): T & { url: string } => ({ ...rule, url: `${webOrigin}/rules/${rule.id}` });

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
      if (error instanceof InvalidRule || error instanceof RuleNotFound) {
        return { content: [{ type: "text", text: error.message }], isError: true };
      }
      log("mcp.tool_failed", { tool, ruleId, error: describeError(error) });
      return { content: [{ type: "text", text: `${tool} failed because of a server error. The server log has the details.` }], isError: true };
    }
  }

  server.registerTool(
    "create_rule",
    {
      description:
        "Create a Rule: one sentence about how the product behaves, checkable as 'the product does this or not'. " +
        "The first version is pending until a person reviews it in the Rulark web app. " +
        "A sentence that another Rule in the same Area already has is refused, with that Rule's id.",
      inputSchema: z.object({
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
    (input) => respond("create_rule", undefined, async () => withUrl(await createRule(db, input))),
  );

  server.registerTool(
    "change_rule",
    {
      description:
        "Change a Rule's sentence, examples or reason. Fields left out keep their current value. " +
        "On an approved Rule this creates a pending version; readers keep the approved version until a person " +
        "approves the change in the Rulark web app. Changing a Rule that already has a pending version replaces it.",
      inputSchema: z.object({
        id: z.string().describe("The Rule id, e.g. RULE-042."),
        sentence: z.string().optional().describe("The new sentence."),
        examples: z.array(z.string()).optional().describe("The full new list of examples; an empty list removes them all."),
        reason: z.string().nullable().optional().describe("The new reason; null removes it."),
      }),
      outputSchema: ruleShape,
    },
    ({ id, ...change }) => respond("change_rule", id, async () => withUrl(withNote(await changeRule(db, id, change)))),
  );

  server.registerTool(
    "withdraw_pending_change",
    {
      description:
        "Withdraw the pending change of an approved Rule, for example when the person no longer wants it. " +
        "The approved version stays in effect, and the withdrawn version stays in the Rule's history. " +
        "A Rule that was never approved cannot be withdrawn; change it with change_rule instead.",
      inputSchema: z.object({ id: z.string().describe("The Rule id, e.g. RULE-042.") }),
      outputSchema: ruleShape,
    },
    ({ id }) => respond("withdraw_pending_change", id, async () => withUrl(await withdrawPending(db, id))),
  );

  server.registerTool(
    "get_rule",
    {
      description:
        "Read a Rule by id (e.g. RULE-042). Returns the approved version and, when one exists, the pending version.",
      inputSchema: z.object({ id: z.string() }),
      outputSchema: ruleShape,
    },
    ({ id }) => respond("get_rule", id, async () => withUrl(withNote(await getRule(db, id)))),
  );

  server.registerTool(
    "list_areas",
    {
      description: "List the Areas that have Rules.",
      inputSchema: z.object({}),
      outputSchema: z.object({ areas: z.array(z.string()) }),
    },
    () => respond("list_areas", undefined, async () => ({ areas: await listAreas(db) })),
  );

  server.registerTool(
    "list_rules",
    {
      description: "List Rules with the sentence in effect (the latest approved one, or the pending one for a Rule never approved) and their status, optionally only one Area.",
      inputSchema: z.object({ area: z.string().optional() }),
      outputSchema: z.object({ rules: z.array(summaryShape) }),
    },
    ({ area }) => respond("list_rules", undefined, async () => ({ rules: (await listRules(db, { area })).map(withUrl) })),
  );

  return server;
}
