import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import { createServer, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { streamAntigravityReply } from "@/lib/providers/antigravity/stream-antigravity-reply";
import { streamClaudeCodeReply } from "@/lib/providers/claude-code/stream-claude-code-reply";
import { streamCodexReply } from "@/lib/providers/codex/stream-codex-reply";
import { disposeWarmProviderClis } from "@/lib/providers/warm-provider-cli";
import { antigravityWorkspaceDirectory, toMcpToolDefinitions } from "@/lib/tools/provider-tool-adapters";
import { describeToolsForGenericCaller, executeWorkspaceTool, type ToolExecutionDeps } from "@/lib/tools/workspace-tools";
import { WorkspaceSessionStore } from "@/lib/tools/workspace-session-store";

function hasCli(cmd: string): boolean {
  try {
    execFileSync(cmd, ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

// Pictures from Wikimedia Commons (Binary search tree with weights.svg; AV valves human heart.png), as 330 px copies.
// Stored on white, as fetchThumbnailDataUrl sends them. Their titles say nothing, so only a model that looks at the attached pictures can tell which one is the heart.
const fixture = (name: string) => `data:image/png;base64,${readFileSync(path.join(__dirname, "../../e2e/fixtures/pictures", name)).toString("base64")}`;
const PICTURES: Record<string, string> = { "https://upload.wikimedia.org/thumb/960px-a.png": fixture("binary-tree.png"), "https://upload.wikimedia.org/thumb/960px-b.png": fixture("heart.png") };
const session = new WorkspaceSessionStore();
const deps: ToolExecutionDeps = {
  getActiveWorkstation: async () => null,
  setWorkstationPage: async () => null,
  processPage: async () => { throw new Error("no document in this test"); },
  getUiState: () => session.getState("mt"),
  applyCommand: (command) => session.applyCommand("mt", command),
  findImages: async () => Object.keys(PICTURES).map((url, i) => ({ url, title: `Picture ${"AB"[i]}.png`, size: "330x200", credit: "Wikimedia Commons", description: "" })),
  fetchThumbnail: async (url) => PICTURES[url] ?? null,
};
const PROMPT = "Call find_images once with the words \"heart\". Then reply with one line only: the number of the attached picture that shows a heart, a semicolon, and what picture 1 shows in at most four words.";
const readAnswer = (text: string) => ({ heart: text.match(/\b([12])\b/)?.[1], text });

describe("found pictures are shown to the model (decision 22)", () => {
  const cleanup: Array<() => Promise<unknown>> = [];
  afterAll(async () => {
    await disposeWarmProviderClis();
    for (const step of cleanup) await step();
  });

  it.skipIf(!hasCli("codex"))("Codex sees the attached thumbnails and tells the heart from the tree", async () => {
    const workingDirectory = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-mt-pictures-"));
    cleanup.push(() => fs.rm(workingDirectory, { recursive: true, force: true }));
    let text = "";
    for await (const event of streamCodexReply({
      model: "gpt-6-luna",
      workingDirectory,
      workspaceTools: true,
      prompt: PROMPT,
      onToolCall: (name, args) => executeWorkspaceTool(name, args, deps),
    })) if (event.type === "text-delta") text += event.text;
    console.info("[model-test] Codex picture answer", { text });
    expect(readAnswer(text).heart).toBe("2");
    expect(text).toMatch(/tree|graph|node|diagram/i);
  });

  /** A stand-in for the app's /api/tools/execute route, so the real MCP server script runs against the test's tools. */
  async function startMcpServers() {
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
    const servers = { synapse_workspace: {
      command: process.execPath,
      args: [path.join(process.cwd(), "src/lib/tools/mcp-workspace-server.mjs")],
      env: { SYNAPSE_TOOL_API_URL: `http://127.0.0.1:${port}`, SYNAPSE_TOOL_TOKEN_FILE: path.join(dir, "token"), SYNAPSE_WORKSPACE_SESSION: "mt", SYNAPSE_MCP_TOOLS_JSON: JSON.stringify(toMcpToolDefinitions()) },
    } };
    const configPath = path.join(dir, "mcp.json");
    await fs.writeFile(configPath, JSON.stringify({ mcpServers: servers }));
    return { servers, configPath };
  }

  it.skipIf(!hasCli("claude"))("Claude Code gets the thumbnails through the MCP server and tells the heart from the tree", async () => {
    const { configPath } = await startMcpServers();
    let text = "";
    for await (const event of streamClaudeCodeReply({ model: "haiku", prompt: PROMPT, mcpConfigPath: configPath })) if (event.type === "text-delta") text += event.text;
    console.info("[model-test] Claude Code picture answer", { text });
    expect(readAnswer(text).heart).toBe("2");
    expect(text).toMatch(/tree|graph|node|diagram/i);
  });

  it.skipIf(!hasCli("agy"))("Antigravity gets the thumbnails through the MCP server and tells the heart from the tree", async () => {
    const { servers } = await startMcpServers();
    const workingDirectory = await antigravityWorkspaceDirectory("model-test-pictures", servers);
    let text = "";
    for await (const event of streamAntigravityReply({ model: "gemini-4-hydrogen-low", prompt: PROMPT, systemPrompt: describeToolsForGenericCaller(), mcpServers: servers, workingDirectory, workspaceSessionKey: "model-test-pictures" })) if (event.type === "text-delta") text += event.text;
    console.info("[model-test] Antigravity picture answer", { text });
    expect(readAnswer(text).heart).toBe("2");
    expect(text).toMatch(/tree|graph|node|diagram/i);
  });
});
