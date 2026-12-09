import { execFileSync } from "node:child_process";
import fs from "node:fs/promises";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { streamClaudeCodeReply } from "@/lib/providers/claude-code/stream-claude-code-reply";
import { disposeWarmProviderClis } from "@/lib/providers/warm-provider-cli";
import { toMcpToolDefinitions } from "@/lib/tools/provider-tool-adapters";
import { executeWorkspaceTool, type ToolExecutionDeps } from "@/lib/tools/workspace-tools";
import { WorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { createStreamedCanvasPreviewer } from "@/lib/workspace/preview-streamed-canvas";
import { EMPTY_CANVAS, type CanvasState } from "@/lib/workspace/canvas-state";

function hasCli(cmd: string): boolean {
  try {
    execFileSync(cmd, ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const session = new WorkspaceSessionStore();
const deps: ToolExecutionDeps = {
  getActiveWorkstation: async () => null,
  setWorkstationPage: async () => null,
  processPage: async () => { throw new Error("no document in this test"); },
  getUiState: () => session.getState("mt"),
  applyCommand: (command) => session.applyCommand("mt", command),
};
const PROMPT = "Teach the four chambers of the heart on screen: call put_elements once with four text boxes (ids ra, la, rv, lv) in a 2 by 2 grid, each box two short sentences on what that chamber does. Then say one sentence.";

describe("boxes show while a put_elements call streams in (decision 20)", () => {
  const cleanup: Array<() => Promise<unknown>> = [];
  afterAll(async () => {
    await disposeWarmProviderClis();
    for (const step of cleanup) await step();
  });

  /** A stand-in for the app's /api/tools/execute route, so the real MCP server script runs against the test's tools. */
  async function startMcpServer(): Promise<string> {
    const token = "model-test-token";
    const server: Server = createServer((request, response) => {
      let body = "";
      request.on("data", (chunk) => (body += chunk));
      request.on("end", async () => {
        if (request.headers["x-synapse-tool-token"] !== token) return void response.writeHead(401).end();
        const { name, arguments: args } = JSON.parse(body) as { name: string; arguments: unknown };
        const out = await executeWorkspaceTool(name, args, deps);
        response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(out));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    cleanup.push(() => new Promise((resolve) => server.close(resolve)));
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-mt-mcp-"));
    cleanup.push(() => fs.rm(dir, { recursive: true, force: true }));
    await fs.writeFile(path.join(dir, "token"), token, { mode: 0o600 });
    const port = (server.address() as { port: number }).port;
    const configPath = path.join(dir, "mcp.json");
    await fs.writeFile(configPath, JSON.stringify({ mcpServers: { synapse_workspace: {
      command: process.execPath,
      args: [path.join(process.cwd(), "src/lib/tools/mcp-workspace-server.mjs")],
      env: { SYNAPSE_TOOL_API_URL: `http://127.0.0.1:${port}`, SYNAPSE_TOOL_TOKEN_FILE: path.join(dir, "token"), SYNAPSE_WORKSPACE_SESSION: "mt", SYNAPSE_MCP_TOOLS_JSON: JSON.stringify(toMcpToolDefinitions()) },
    } } }));
    return configPath;
  }

  it.skipIf(!hasCli("claude"))("Claude Code: each box shows as a preview before the real call lands, and the real canvas matches", async () => {
    const configPath = await startMcpServer();
    const startedAt = Date.now();
    const preview = createStreamedCanvasPreviewer(() => session.getState("mt").canvas ?? EMPTY_CANVAS);
    const previews: Array<{ atMs: number; ids: string[] }> = [];
    let realAtMs = 0;
    let real: CanvasState | null = null;
    session.subscribe("mt", (command) => {
      if (command.type === "set_canvas" && !real) {
        realAtMs = Date.now() - startedAt;
        real = command.canvas;
      }
    });
    for await (const event of streamClaudeCodeReply({ model: process.env.SYNAPSE_MT_CLAUDE_MODEL || "haiku", prompt: PROMPT, mcpConfigPath: configPath })) {
      if (event.type !== "tool-input" && event.type !== "tool-finished") continue;
      const command = preview(event);
      if (command?.canvas) previews.push({ atMs: Date.now() - startedAt, ids: command.canvas.elements.map((element) => element.id) });
    }
    const timing = { previews, realAtMs, firstBoxEarlierMs: realAtMs - (previews[0]?.atMs ?? realAtMs) };
    // Passing tests hide console output, so the timing goes to a file as well.
    await fs.writeFile(path.join(os.tmpdir(), "synapse-mt-preview-timing.json"), JSON.stringify(timing, null, 2));
    console.info("[model-test] streamed canvas previews", timing);

    expect(real).not.toBeNull();
    expect(previews.length).toBeGreaterThanOrEqual(2);
    expect(previews[0].atMs).toBeLessThan(realAtMs);
    expect(previews.at(-1)!.ids).toEqual(real!.elements.map((element) => element.id));
  });
});
