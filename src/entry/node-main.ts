// Starts Rulark on Node from environment variables (npm start, npm run dev, Docker).
import { logToStderr } from "../log";
import { HOST } from "./local-host";
import { start } from "./node";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("DATABASE_URL is not set");
const port = Number(process.env.PORT ?? 8787);
start({ databaseUrl, port });
logToStderr("server.started", { url: `http://${HOST}:${port}`, mcp: "/mcp" });
