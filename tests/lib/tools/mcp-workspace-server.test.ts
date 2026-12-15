import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { createInterface } from "node:readline";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SERVER = path.resolve(__dirname, "../../../src/lib/tools/mcp-workspace-server.mjs");

type Received = { headers: IncomingMessage["headers"]; body: Record<string, unknown> };

/** The app's /api/tools/execute on a free loopback port; each test sets how it answers. */
let app: Server;
let received: Received[];
let answer: (res: ServerResponse) => void;
let child: ChildProcessWithoutNullStreams | undefined;

beforeEach(async () => {
  received = [];
  answer = (res) => res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ ok: true, result: { done: true } }));
  app = createServer((req, res) => {
    let raw = "";
    req.on("data", (chunk) => { raw += chunk; });
    req.on("end", () => {
      received.push({ headers: req.headers, body: JSON.parse(raw) });
      answer(res);
    });
  });
  await new Promise<void>((resolve) => app.listen(0, "127.0.0.1", resolve));
});

afterEach(async () => {
  child?.kill();
  child = undefined;
  await new Promise((resolve) => app.close(resolve));
});

/** Starts the MCP server as a CLI would, and returns a call that sends one JSON-RPC request and reads its answer. */
function startMcpServer(env: Record<string, string> = {}) {
  const port = (app.address() as AddressInfo).port;
  child = spawn(process.execPath, [SERVER], {
    env: {
      ...process.env,
      SYNAPSE_TOOL_API_URL: `http://127.0.0.1:${port}`,
      SYNAPSE_TOOL_TOKEN: "token-123",
      SYNAPSE_WORKSPACE_SESSION: "ws-1",
      SYNAPSE_MCP_TOOLS_JSON: JSON.stringify([{ name: "put_elements", description: "Put boxes", inputSchema: { type: "object" } }]),
      ...env,
    },
  });
  const lines = createInterface({ input: child.stdout });
  const waiting = new Map<number, (message: Record<string, unknown>) => void>();
  lines.on("line", (line) => {
    const message = JSON.parse(line);
    waiting.get(message.id)?.(message);
  });
  let nextId = 1;
  const stderr: string[] = [];
  child.stderr.on("data", (chunk) => stderr.push(String(chunk)));
  return {
    stderr,
    writeLine: (line: string) => child!.stdin.write(`${line}\n`),
    call: (method: string, params?: unknown) => {
      const id = nextId++;
      const reply = new Promise<Record<string, unknown>>((resolve) => waiting.set(id, resolve));
      child!.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      return reply;
    },
  };
}

describe("mcp-workspace-server", () => {
  it("answers initialize with its name and the client's protocol version, and lists the tools it was given", async () => {
    const mcp = startMcpServer();
    expect(await mcp.call("initialize", { protocolVersion: "2025-06-18" })).toMatchObject({
      result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "synapse_workspace" } },
    });
    expect(await mcp.call("tools/list")).toMatchObject({ result: { tools: [{ name: "put_elements" }] } });
  });

  it("posts a tool call to the app with the tool token, the session, and returns the result as text", async () => {
    const mcp = startMcpServer({ SYNAPSE_TOOL_ROLE: "builder" });
    const reply = await mcp.call("tools/call", { name: "put_elements", arguments: { elements: [] } });
    expect(received).toHaveLength(1);
    expect(received[0].headers["x-synapse-tool-token"]).toBe("token-123");
    expect(received[0].body).toEqual({ sessionKey: "ws-1", name: "put_elements", arguments: { elements: [] } });
    expect(reply).toMatchObject({ result: { content: [{ type: "text", text: JSON.stringify({ done: true }) }], isError: false } });
  });

  it("unpacks JSON-stringified arguments before posting, and forwards malformed strings intact", async () => {
    const mcp = startMcpServer();
    await mcp.call("tools/call", { name: "show_page", arguments: '{"page": 2}' });
    await mcp.call("tools/call", { name: "show_page", arguments: "{not json" });
    expect(received[0].body).toEqual({ sessionKey: "ws-1", name: "show_page", arguments: { page: 2 } });
    expect(received[1].body).toEqual({ sessionKey: "ws-1", name: "show_page", arguments: "{not json" });
  });

  it("reads the token from the token file when one is named, so it never sits in the CLI's settings", async () => {
    const fs = await import("node:fs/promises");
    const os = await import("node:os");
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-mcp-"));
    try {
      await fs.writeFile(path.join(dir, "token"), "from-file\n");
      const mcp = startMcpServer({ SYNAPSE_TOOL_TOKEN: "", SYNAPSE_TOOL_TOKEN_FILE: path.join(dir, "token") });
      await mcp.call("tools/call", { name: "get_workspace_state" });
      expect(received[0].headers["x-synapse-tool-token"]).toBe("from-file");
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it("passes the app's images on as MCP image items and skips anything that is not an image data URL", async () => {
    answer = (res) => res.writeHead(200).end(JSON.stringify({ ok: true, result: {}, imageUrl: "data:image/png;base64,AAAA", imageUrls: ["data:image/jpeg;base64,BBBB", "https://example.com/x.png"] }));
    const mcp = startMcpServer();
    const reply = await mcp.call("tools/call", { name: "perceive_page" });
    expect((reply.result as { content: unknown[] }).content).toEqual([
      { type: "text", text: "{}" },
      { type: "image", mimeType: "image/png", data: "AAAA" },
      { type: "image", mimeType: "image/jpeg", data: "BBBB" },
    ]);
  });

  it("marks the call failed when the app refuses it or answers with something that is not JSON", async () => {
    answer = (res) => res.writeHead(403).end(JSON.stringify({ ok: false, result: { error: "Bad tool token." } }));
    const mcp = startMcpServer();
    expect(await mcp.call("tools/call", { name: "put_elements" })).toMatchObject({ result: { isError: true, content: [{ text: JSON.stringify({ error: "Bad tool token." }) }] } });
    answer = (res) => res.writeHead(500).end("<html>oops</html>");
    expect(await mcp.call("tools/call", { name: "put_elements" })).toMatchObject({ result: { isError: true, content: [{ text: JSON.stringify({ error: "Invalid tool bridge response." }) }] } });
  });

  it("marks the call failed with the cause when the app cannot be reached", async () => {
    const mcp = startMcpServer({ SYNAPSE_TOOL_API_URL: "http://127.0.0.1:1" });
    const reply = await mcp.call("tools/call", { name: "put_elements" });
    expect(reply).toMatchObject({ result: { isError: true } });
    expect(JSON.parse((reply.result as { content: Array<{ text: string }> }).content[0].text).error).toBeTruthy();
  });

  it("answers an unknown method with a JSON-RPC error, and logs a line that is not JSON to stderr without answering it", async () => {
    const mcp = startMcpServer();
    mcp.writeLine("not json");
    expect(await mcp.call("resources/list")).toMatchObject({ error: { code: -32601, message: "Unsupported method: resources/list" } });
    // stderr is its own pipe, so its line can land after the stdout answer.
    await vi.waitFor(() => expect(mcp.stderr.join("")).toContain("[McpWorkspaceServer] skipped a line that is not JSON"));
  });
});
