import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createRule, getRule, InvalidRule, listAreas, listRules, RuleNotFound, ruleStatuses } from "../core/rules";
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
  })
  .nullable();

const ruleShape = z.object({
  id: z.string(),
  area: z.string(),
  status: z.enum(ruleStatuses),
  approved: versionShape,
  pending: versionShape,
});

const summaryShape = z.object({
  id: z.string(),
  area: z.string(),
  sentence: z.string(),
  status: z.enum(ruleStatuses),
});

type ToolResult = { content: { type: "text"; text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean };

export function createMcpServer({ db, log }: { db: Db; log: Log }): McpServer {
  const server = new McpServer({ name: "rulark", version: "0.0.0" });

  // Domain errors go back to the caller as is; any other fault is logged once here and reaches the caller as a
  // generic error, so database messages (which can quote Rule text) stay in the log.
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
        "The first version is pending until a person reviews it in the Rulark web app.",
      inputSchema: z.object({
        area: z.string().describe("Part of the product the rule belongs to, e.g. 'Checkout'."),
        sentence: z.string().describe("The behavior, in one sentence."),
        examples: z
          .array(z.string())
          .optional()
          .describe("Optional examples in free text, written as Given / When / Then."),
        reason: z.string().optional().describe("Optional: why the rule exists."),
      }),
      outputSchema: ruleShape,
    },
    (input) => respond("create_rule", undefined, () => createRule(db, input)),
  );

  server.registerTool(
    "get_rule",
    {
      description:
        "Read a Rule by id (e.g. RULE-042). Returns the approved version and, when one exists, the pending version.",
      inputSchema: z.object({ id: z.string() }),
      outputSchema: ruleShape,
    },
    ({ id }) => respond("get_rule", id, () => getRule(db, id)),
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
      description: "List Rules with their current sentence and status, optionally only one Area.",
      inputSchema: z.object({ area: z.string().optional() }),
      outputSchema: z.object({ rules: z.array(summaryShape) }),
    },
    ({ area }) => respond("list_rules", undefined, async () => ({ rules: await listRules(db, { area }) })),
  );

  return server;
}
