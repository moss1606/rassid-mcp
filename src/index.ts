#!/usr/bin/env node
/**
 * rassid-mcp: read-only MCP server for a RASSID Pro shop database.
 *
 *   rassid-mcp [--db path] [--http port]
 *
 * Default transport is stdio (Claude Desktop, Claude Code). With --http the server
 * listens on 127.0.0.1 only (Streamable HTTP, stateless). Set RASSID_MCP_TOKEN to
 * require "Authorization: Bearer <token>" on every HTTP request.
 */
import { createServer as createHttpServer } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { openReadOnly } from "./db.js";
import { createServer } from "./server.js";

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const dbPath = arg("--db") ?? process.env.RASSID_DB ?? "data/demo.sqlite";
const db = openReadOnly(dbPath);
const httpPort = arg("--http");

if (!httpPort) {
  await createServer(db).connect(new StdioServerTransport());
  console.error(`rassid-mcp: stdio, database ${dbPath} (read-only)`);
} else {
  const token = process.env.RASSID_MCP_TOKEN;
  const authorized = (header: string | undefined) => {
    if (!token) return true;
    const a = Buffer.from(header ?? ""), b = Buffer.from(`Bearer ${token}`);
    return a.length === b.length && timingSafeEqual(a, b);
  };
  createHttpServer(async (req, res) => {
    if (req.url !== "/mcp") { res.writeHead(404).end(); return; }
    if (!authorized(req.headers.authorization)) { res.writeHead(401).end(); return; }
    // Stateless: a fresh server and transport per request.
    const server = createServer(db);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { transport.close(); server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res);
  }).listen(Number(httpPort), "127.0.0.1", () => {
    console.error(`rassid-mcp: http://127.0.0.1:${httpPort}/mcp, database ${dbPath} (read-only)${token ? ", token required" : ""}`);
  });
}
