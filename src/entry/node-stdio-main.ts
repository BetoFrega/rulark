// Serves Rulark's MCP tools over stdio, for the Claude Code plugin (plugin/bin/rulark-mcp).
// stdout carries the MCP messages, so logs go to stderr only.
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import pg from "pg";
import { createDb } from "../db/client";
import { logToStderr } from "../log";
import { createMcpServer } from "../mcp/server";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set");
const pool = new pg.Pool({ connectionString: databaseUrl, allowExitOnIdle: true });
await createMcpServer({ db: createDb(pool), log: logToStderr }).connect(new StdioServerTransport());
logToStderr("mcp_stdio.started", {});
