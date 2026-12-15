#!/usr/bin/env node
/**
 * Minimal zero-dependency stdio MCP server exposing Synapse Local's canonical
 * workspace tools to Claude Code and Antigravity CLI without touching host files.
 */
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";

const API_BASE = process.env.SYNAPSE_TOOL_API_URL || "http://127.0.0.1:3000";
const TOKEN = process.env.SYNAPSE_TOOL_TOKEN_FILE
  ? readFileSync(process.env.SYNAPSE_TOOL_TOKEN_FILE, "utf-8").trim()
  : process.env.SYNAPSE_TOOL_TOKEN || "";
const SESSION_KEY = process.env.SYNAPSE_WORKSPACE_SESSION || "default";

const TOOLS = JSON.parse(process.env.SYNAPSE_MCP_TOOLS_JSON || "[]");

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function parseDataUrlImage(dataUrl) {
  if (typeof dataUrl !== "string") return null;
  const match = /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i.exec(dataUrl);
  if (!match) return null;
  return { type: "image", mimeType: match[1], data: match[2] };
}

function normalizeArgs(args) {
  if (typeof args === "string") {
    try {
      const parsed = JSON.parse(args);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {
      // Forward malformed JSON string as-is so executeWorkspaceTool returns a clear parse error.
    }
    return args;
  }
  return args ?? {};
}

async function callTool(name, args) {
  const res = await fetch(`${API_BASE}/api/tools/execute`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-synapse-tool-token": TOKEN,
    },
    body: JSON.stringify({ sessionKey: SESSION_KEY, name, arguments: normalizeArgs(args) }),
  });
  const payload = await res.json().catch(() => ({ ok: false, result: { error: "Invalid tool bridge response." } }));
  const content = [{ type: "text", text: JSON.stringify(payload.result ?? payload) }];
  for (const dataUrl of [payload.imageUrl, ...(Array.isArray(payload.imageUrls) ? payload.imageUrls : [])]) {
    const imageItem = parseDataUrlImage(dataUrl);
    if (imageItem) content.push(imageItem);
  }
  return {
    content,
    isError: !res.ok || payload.ok === false,
  };
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", async (line) => {
  if (!line.trim()) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch (error) {
    // stdout carries the protocol, so the log goes to stderr, which the CLI keeps as the server's log.
    console.error("[McpWorkspaceServer] skipped a line that is not JSON", { length: line.length, cause: error instanceof Error ? error.message : String(error) });
    return;
  }
  const { id, method, params } = req;
  if (id === undefined) return; // JSON-RPC notification

  if (method === "initialize") {
    send({
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: params?.protocolVersion || "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "synapse_workspace", version: "0.1.0" },
      },
    });
    return;
  }

  if (method === "tools/list") {
    send({ jsonrpc: "2.0", id, result: { tools: TOOLS } });
    return;
  }

  if (method === "tools/call") {
    try {
      const result = await callTool(params?.name, params?.arguments);
      send({ jsonrpc: "2.0", id, result });
    } catch (err) {
      send({
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify({ error: err instanceof Error ? err.message : String(err) }) }],
          isError: true,
        },
      });
    }
    return;
  }

  send({ jsonrpc: "2.0", id, error: { code: -32601, message: `Unsupported method: ${method}` } });
});
