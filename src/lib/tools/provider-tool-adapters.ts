import { createHash, randomBytes, randomUUID } from "node:crypto";
import { getProviderWorkingDirectory } from "../providers/get-provider-working-directory";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { WORKSPACE_TOOLS } from "./workspace-tools";

const GLOBAL_TOKEN_KEY = "__synapseLocalToolExecToken__";
const GLOBAL_MCP_DIR_KEY = "__synapseLocalEphemeralMcpDir__";

export function getToolExecToken(): string {
  const g = globalThis as Record<string, unknown>;
  let token = g[GLOBAL_TOKEN_KEY] as string | undefined;
  if (!token) {
    token = randomBytes(24).toString("hex");
    g[GLOBAL_TOKEN_KEY] = token;
  }
  return token;
}

async function ensurePrivateRuntimeDir(): Promise<string> {
  const g = globalThis as Record<string, unknown>;
  let dir = g[GLOBAL_MCP_DIR_KEY] as string | undefined;
  if (!dir) {
    const cacheBase = path.join(os.homedir(), ".cache", "synapse-local");
    await fs.mkdir(cacheBase, { recursive: true, mode: 0o700 });
    dir = await fs.mkdtemp(path.join(cacheBase, "mcp-"));
    g[GLOBAL_MCP_DIR_KEY] = dir;
    process.once("exit", () => {
      try {
        fsSync.rmSync(dir!, { recursive: true, force: true });
      } catch {
        // best-effort cleanup on exit
      }
    });
  } else {
    // Something cleared the cache folder while the app ran: make it again, or every tool turn fails.
    await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  }
  return dir;
}

async function ensureTokenFile(): Promise<string> {
  const dir = await ensurePrivateRuntimeDir();
  const tokenPath = path.join(dir, "tool-token");
  await fs.writeFile(tokenPath, getToolExecToken(), { encoding: "utf-8", mode: 0o600 });
  return tokenPath;
}

/** Codex app-server `thread/start` `dynamicTools` schema adapter. */
export function toCodexDynamicTools() {
  return WORKSPACE_TOOLS.map((tool) => ({
    type: "function",
    name: tool.name,
    description: tool.description,
    inputSchema: tool.parameters,
  }));
}

/** Standard MCP `tools/list` schema adapter (shared by Claude Code & Antigravity). */
export function toMcpToolDefinitions() {
  return WORKSPACE_TOOLS.map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.parameters,
  }));
}

export async function buildMcpServerConfig(sessionKey = "default", apiBaseUrl = "http://127.0.0.1:3000") {
  const serverScript = path.join(process.cwd(), "src", "lib", "tools", "mcp-workspace-server.mjs");
  const tokenFile = await ensureTokenFile();
  return {
    synapse_workspace: {
      command: process.execPath,
      args: [serverScript],
      env: {
        SYNAPSE_TOOL_API_URL: apiBaseUrl,
        SYNAPSE_TOOL_TOKEN_FILE: tokenFile,
        SYNAPSE_WORKSPACE_SESSION: sessionKey,
        SYNAPSE_MCP_TOOLS_JSON: JSON.stringify(toMcpToolDefinitions()),
      },
    },
  };
}

/** Writes an ephemeral session-only MCP config JSON inside a private user-cache dir for Claude Code. */
export async function writeEphemeralMcpConfig(sessionKey = "default", apiBaseUrl = "http://127.0.0.1:3000"): Promise<string> {
  const dir = await ensurePrivateRuntimeDir();
  const filePath = path.join(dir, `mcp-${sessionKey.replace(/[^a-zA-Z0-9_-]/g, "_")}.json`);
  const servers = await buildMcpServerConfig(sessionKey, apiBaseUrl);
  await fs.writeFile(filePath, JSON.stringify({ mcpServers: servers }), {
    encoding: "utf-8",
    mode: 0o600,
  });
  return filePath;
}

/**
 * agy discovers MCP config relative to cwd, separately from its --settings schema.
 * One stable folder per workspace session (inside the provider work folder), so resumed conversations and warm workers survive reloads.
 */
export async function antigravityWorkspaceDirectory(sessionKey: string, servers: Record<string, unknown>) {
  const key = createHash("sha256").update(sessionKey).digest("hex").slice(0, 32);
  const dir = path.join(await getProviderWorkingDirectory(), `workspace-${key}`);
  const agents = path.join(dir, ".agents");
  await fs.mkdir(agents, { recursive: true, mode: 0o700 });
  const temp = path.join(agents, randomUUID());
  await fs.writeFile(temp, JSON.stringify({ mcpServers: servers }), { mode: 0o600 });
  await fs.rename(temp, path.join(agents, "mcp_config.json"));
  return dir;
}

/** Gemini CLI's built-in tools a voice turn may use: reading its own empty folder and the web, never commands or writes. */
export const GEMINI_CLI_READ_ONLY_TOOLS = ["read_file", "list_directory", "glob", "grep_search", "google_web_search", "web_fetch"];

/**
 * Gemini CLI reads MCP servers and tool limits from `.gemini/settings.json` in its working folder. One stable folder
 * per workspace session (resumed sessions are kept per folder), or one shared folder for turns without screen tools.
 * The folder is trusted for the run only (GEMINI_CLI_TRUST_WORKSPACE), so nothing is written to the user's own
 * Gemini settings. Our MCP server is trusted, so its calls need no confirmation nobody could give mid-voice-turn.
 */
export async function geminiCliWorkspaceDirectory(sessionKey: string, servers?: Record<string, unknown>): Promise<string> {
  const key = servers ? `workspace-${createHash("sha256").update(sessionKey).digest("hex").slice(0, 32)}` : "plain";
  const dir = path.join(await getProviderWorkingDirectory(), "gemini-cli", key);
  const settingsDir = path.join(dir, ".gemini");
  await fs.mkdir(settingsDir, { recursive: true, mode: 0o700 });
  const mcpServers = Object.fromEntries(
    Object.entries(servers ?? {}).map(([name, server]) => [name, { ...(server as Record<string, unknown>), trust: true }]),
  );
  const temp = path.join(settingsDir, randomUUID());
  await fs.writeFile(temp, JSON.stringify({ mcpServers, tools: { core: GEMINI_CLI_READ_ONLY_TOOLS } }), { mode: 0o600 });
  await fs.rename(temp, path.join(settingsDir, "settings.json"));
  return dir;
}
