/** The one interface every provider adapter implements: prompt in, text deltas out. */

export interface ProviderReplyRequest {
  prompt: string;
  model: string;
  /** How to start the CLI: the user's own command name or full path. Defaults to the provider's standard name. */
  command?: string;
  /** Folder the CLI runs in. The dispatcher passes an empty one (see get-provider-working-directory.ts). */
  workingDirectory?: string;
  /** Continue an earlier conversation with this provider. */
  sessionId?: string;
  systemPrompt?: string;
  /** Enable Synapse workspace tools for this turn. */
  workspaceTools?: boolean;
  /** The fast voice of a two-model turn (decision 16): it speaks first and builds nothing, so it asks for low effort. */
  talker?: boolean;
  /**
   * Phase 8 decision 11: a "voice" session talks and plans parts, a "builder" session builds them. Each gets only its
   * own tools, and its own warm worker. Left out, one model talks and builds.
   */
  toolRole?: "voice" | "builder";
  /** Workspace session key for live UI command routing. */
  workspaceSessionKey?: string;
  /** Ephemeral MCP config path for Claude Code when workspaceTools is enabled. */
  mcpConfigPath?: string;
  /** Ephemeral MCP servers map for Antigravity when workspaceTools is enabled. */
  mcpServers?: Record<string, unknown>;
  /** In-process tool executor (used by Codex dynamicTools). */
  onToolCall?: (
    name: string,
    args: unknown,
  ) => Promise<{ ok: boolean; result: Record<string, unknown>; imageUrl?: string; imageUrls?: string[] }>;
  /** Aborting stops the CLI process. */
  signal?: AbortSignal;
}

export type ProviderReplyEvent =
  | { type: "text-delta"; text: string }
  /** The input of the tool call now streaming, so far (decision 20: finished boxes show as previews). */
  | { type: "tool-input"; tool: string; partialJson: string }
  /** The tool call's result went back to the model, so its previews are replaced or dropped. */
  | { type: "tool-finished" }
  | { type: "done"; sessionId: string | null; durationMs: number };

/** What a provider's line parser reports; every adapter maps its CLI's own events to these. */
export type ProviderCliStreamLine =
  | { kind: "session-started"; sessionId: string }
  | { kind: "text-delta"; text: string }
  | StreamedToolInputLine
  | { kind: "finished"; sessionId: string | null; isError: boolean; resultText: string; durationMs: number };

/** A tool call's input as it streams in, then the moment its result goes back (decision 20; Claude Code only). */
export type StreamedToolInputLine =
  | { kind: "tool-input-start"; tool: string }
  | { kind: "tool-input-delta"; json: string }
  | { kind: "tool-finished" };

/** A failure the user should see as-is (CLI missing, unknown model, provider error). */
export class ProviderReplyError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ProviderReplyError";
  }
}

/** Parses one line of a CLI's JSON stream. A line that is not JSON throws, naming the CLI and showing its start. */
export function parseJsonStreamLine<T>(line: string, cliName: string): T {
  try {
    return JSON.parse(line) as T;
  } catch (error) {
    throw new SyntaxError(`${cliName} stream line is not JSON: ${JSON.stringify(line.slice(0, 120))}`, { cause: error });
  }
}
