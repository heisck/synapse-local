import { createHash, randomBytes } from "node:crypto";
import { getProviderWorkingDirectory } from "../providers/get-provider-working-directory";
import fsSync from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { writeFileAtomic } from "../files/write-file-atomic";
import { workspaceToolsForRole, type ToolRole } from "./workspace-tools";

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

/** The file naming the process that owns a token folder, so a later start can tell an abandoned folder from a live one. */
const RUNTIME_DIR_OWNER_FILE = "owner-pid";
/** A folder from before owner files existed is abandoned once nothing in it changed for this long (each turn rewrites the token). */
const UNOWNED_RUNTIME_DIR_MAX_AGE_MS = 24 * 60 * 60 * 1000;

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM: it exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/**
 * Removes the token folders of servers that are gone. A folder is removed on a clean exit only; a dev server stopped by
 * a signal never runs that, and 212 folders had piled up by 2026-12-11. Returns how many it removed.
 */
export async function sweepAbandonedRuntimeDirs(cacheBase: string, isAlive: (pid: number) => boolean = processIsAlive, now = Date.now()): Promise<number> {
  const entries = await fs.readdir(cacheBase, { withFileTypes: true }).catch(() => []);
  let removed = 0;
  for (const entry of entries) {
    if (!entry.isDirectory() || !entry.name.startsWith("mcp-")) continue;
    const dir = path.join(cacheBase, entry.name);
    try {
      const owner = Number.parseInt(await fs.readFile(path.join(dir, RUNTIME_DIR_OWNER_FILE), "utf8").catch(() => ""), 10);
      if (Number.isSafeInteger(owner) && owner > 0) {
        if (isAlive(owner)) continue;
      } else {
        // The folder's own time is the floor: a server that has made its folder but not yet written its owner file has
        // no files in it, and an empty list would date it to 1970 and sweep it away under that server (review).
        const files = await fs.readdir(dir);
        const changed = Math.max((await fs.stat(dir)).mtimeMs, ...(await Promise.all(files.map(async (name) => (await fs.stat(path.join(dir, name))).mtimeMs))));
        if (now - changed < UNOWNED_RUNTIME_DIR_MAX_AGE_MS) continue;
      }
      await fs.rm(dir, { recursive: true, force: true });
      removed += 1;
    } catch (error) {
      console.warn("[McpRuntimeDir] could not check or remove an old token folder", { dir: entry.name, error });
    }
  }
  if (removed) console.info("[McpRuntimeDir] removed token folders of servers that are gone", { removed });
  return removed;
}

async function makePrivateRuntimeDir(): Promise<string> {
  // XDG_CACHE_HOME like the provider folder, so tests (which point it at a temp folder) never write to the real cache.
  const cacheBase = path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "synapse-local");
  await fs.mkdir(cacheBase, { recursive: true, mode: 0o700 });
  await sweepAbandonedRuntimeDirs(cacheBase);
  const dir = await fs.mkdtemp(path.join(cacheBase, "mcp-"));
  await fs.writeFile(path.join(dir, RUNTIME_DIR_OWNER_FILE), String(process.pid), { encoding: "utf-8", mode: 0o600 });
  process.once("exit", () => {
    try {
      fsSync.rmSync(dir, { recursive: true, force: true });
    } catch (error) {
      console.warn("[McpRuntimeDir] could not remove the token folder on exit", { dir, error });
    }
  });
  return dir;
}

/** One folder per server process. The promise is shared, so two first turns at once make one folder, not two. */
async function ensurePrivateRuntimeDir(): Promise<string> {
  const g = globalThis as Record<string, unknown>;
  const made = g[GLOBAL_MCP_DIR_KEY] as Promise<string> | undefined;
  if (!made) {
    const making = makePrivateRuntimeDir();
    g[GLOBAL_MCP_DIR_KEY] = making;
    // A failed attempt is not kept, so the next turn tries again.
    making.catch(() => {
      if (g[GLOBAL_MCP_DIR_KEY] === making) delete g[GLOBAL_MCP_DIR_KEY];
    });
    return making;
  }
  const dir = await made;
  // Something cleared the cache folder while the app ran: make it again, or every tool turn fails.
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  return dir;
}

async function ensureTokenFile(): Promise<string> {
  const dir = await ensurePrivateRuntimeDir();
  const tokenPath = path.join(dir, "tool-token");
  await fs.writeFile(tokenPath, getToolExecToken(), { encoding: "utf-8", mode: 0o600 });
  return tokenPath;
}

/** Codex app-server `thread/start` `dynamicTools` schema adapter. */
export function toCodexDynamicTools(role?: ToolRole) {
  return workspaceToolsForRole(role).map((tool) => ({
    type: "function",
    name: tool.name,
    description: tool.description,
    inputSchema: tool.parameters,
  }));
}

/** Standard MCP `tools/list` schema adapter (shared by Claude Code & Antigravity). */
export function toMcpToolDefinitions(role?: ToolRole) {
  return workspaceToolsForRole(role).map((tool) => ({
    name: tool.name,
    description: tool.description,
    inputSchema: tool.parameters,
  }));
}

/** `role` gives a voice or builder session only its own tools, and tells the tool route who calls (phase 8 decision 11). */
export async function buildMcpServerConfig(sessionKey = "default", apiBaseUrl = "http://127.0.0.1:3000", role?: ToolRole) {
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
        SYNAPSE_MCP_TOOLS_JSON: JSON.stringify(toMcpToolDefinitions(role)),
        ...(role ? { SYNAPSE_TOOL_ROLE: role } : {}),
      },
    },
  };
}

/** Writes an ephemeral session-only MCP config JSON inside a private user-cache dir for Claude Code. */
export async function writeEphemeralMcpConfig(sessionKey = "default", apiBaseUrl = "http://127.0.0.1:3000", role?: ToolRole): Promise<string> {
  const dir = await ensurePrivateRuntimeDir();
  // One file per role: the voice and the builder of one session run at once with different tools.
  // The hash keeps keys apart that read the same once cleaned ("a.b" and "a_b"), so no session gets another's tools.
  const keyHash = createHash("sha256").update(sessionKey).digest("hex").slice(0, 12);
  const filePath = path.join(dir, `mcp-${sessionKey.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 60)}-${keyHash}${role ? `-${role}` : ""}.json`);
  const servers = await buildMcpServerConfig(sessionKey, apiBaseUrl, role);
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
  await writeFileAtomic(path.join(agents, "mcp_config.json"), JSON.stringify({ mcpServers: servers }), { mode: 0o600, dirMode: 0o700 });
  return dir;
}

/** Gemini CLI's built-in tools a voice turn may use: reading its own empty folder and the web, never commands or writes. */
const GEMINI_CLI_READ_ONLY_TOOLS = ["read_file", "list_directory", "glob", "grep_search", "google_web_search", "web_fetch"];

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
  const mcpServers = Object.fromEntries(
    Object.entries(servers ?? {}).map(([name, server]) => [name, { ...(server as Record<string, unknown>), trust: true }]),
  );
  await writeFileAtomic(path.join(settingsDir, "settings.json"), JSON.stringify({ mcpServers, tools: { core: GEMINI_CLI_READ_ONLY_TOOLS } }), {
    mode: 0o600,
    dirMode: 0o700,
  });
  return dir;
}
