import { execFile } from "node:child_process";
import { resolveCliLaunch } from "../resolve-cli-launch";

/** Codex only accepts these characters in an MCP server's name, so the name is safe as a `-c` key part. */
const PLAIN_SERVER_NAME = /^[A-Za-z0-9_-]+$/;
const LIST_TIMEOUT_MS = 5000;

type RunCodexMcpList = (command: string, cwd: string | undefined, signal?: AbortSignal) => Promise<string>;

const runCodexMcpList: RunCodexMcpList = (command, cwd, signal) =>
  new Promise((resolve, reject) => {
    const launch = resolveCliLaunch(command, ["mcp", "list", "--json"]);
    execFile(launch.file, launch.args, { signal, timeout: LIST_TIMEOUT_MS, maxBuffer: 1024 * 1024, ...(cwd ? { cwd } : {}) }, (error, stdout) =>
      error ? reject(error) : resolve(stdout),
    );
  });

/**
 * What a failed listing may log. The listing holds each server's whole setup, env and headers included, and a failed
 * command's message carries its stderr, so only the first line of the message (the command) and its exit details go out.
 */
function describeListFailure(error: unknown) {
  const { code, signal, killed } = (error ?? {}) as { code?: unknown; signal?: unknown; killed?: unknown };
  return { cause: (error instanceof Error ? error.message : String(error)).split("\n")[0].slice(0, 200), code, signal, killed };
}

/**
 * The user's own MCP servers, named so a Synapse session can turn each off. `-c mcp_servers={}` does not do it: Codex
 * (0.176) merges that into config.toml, and the user's servers still load into every lesson, where the model can call
 * them, and a remote one is dialled on every new conversation (2026-12-09: `figma` and `rea` after the override).
 * Asks the CLI itself (`codex mcp list --json`, about 70 ms); config.toml is never read, as it can hold tokens.
 * A failed listing leaves the servers on, with a warning, rather than failing the learner's turn. `cwd` is the folder
 * the Codex worker runs in, so a project's own `.codex/config.toml` is listed for the same folder it applies to.
 */
export async function listCodexMcpServerNames(
  command: string, cwd: string | undefined, run: RunCodexMcpList = runCodexMcpList, signal?: AbortSignal,
): Promise<string[]> {
  const startedAt = Date.now();
  let output: string;
  try {
    output = await run(command, cwd, signal);
  } catch (error) {
    if (signal?.aborted) throw error;
    console.warn("[CodexReply] could not list the user's MCP servers; they stay on for this session", { command, ...describeListFailure(error) });
    return [];
  }
  let servers: unknown;
  try {
    servers = JSON.parse(output);
  } catch (error) {
    // V8's parse message quotes the text it failed on, so only the error's name is logged.
    console.warn("[CodexReply] MCP server list was not JSON; the user's servers stay on for this session", { command, cause: error instanceof Error ? error.name : "error", outputChars: output.length });
    return [];
  }
  if (!Array.isArray(servers)) {
    console.warn("[CodexReply] MCP server list was not a list; the user's servers stay on for this session", { command, type: typeof servers, outputChars: output.length });
    return [];
  }
  const names: string[] = [];
  for (const server of servers) {
    const name = (server as { name?: unknown } | null)?.name;
    if (typeof name === "string" && PLAIN_SERVER_NAME.test(name)) names.push(name);
    else console.warn("[CodexReply] an MCP server name could not be turned off and stays on", { command, name: String(name).slice(0, 80) });
  }
  console.info("[CodexReply] turning off the user's MCP servers", { command, servers: names, durationMs: Date.now() - startedAt });
  return names;
}

export function buildCodexMcpServersOffArgs(names: string[]): string[] {
  return names.flatMap((name) => ["-c", `mcp_servers.${name}.enabled=false`]);
}
