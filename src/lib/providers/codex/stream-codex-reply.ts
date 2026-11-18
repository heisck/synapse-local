import type { ProviderReplyEvent, ProviderReplyRequest } from "../provider-reply-stream-types";
import { runStreamingProviderCli } from "../run-streaming-provider-cli";
import { parseCodexStreamLine } from "./parse-codex-stream-line";

const CODEX_DISABLED_FEATURES = [
  "shell_tool",
  "unified_exec",
  "browser_use",
  "in_app_browser",
  "apps",
  "hooks",
  "plugins",
  "remote_plugin",
  "skill_search",
  "computer_use",
  "view_image",
] as const;

/**
 * Starts `codex app-server --stdio` in read-only mode with shell, browser, hooks, plugins, and apps disabled.
 * Unlike `codex exec`, `app-server` streams word-by-word (`item/agentMessage/delta`).
 */
export function buildCodexArgs(): string[] {
  return [
    "app-server",
    "--stdio",
    "-c", 'sandbox_mode="read-only"',
    "-c", "mcp_servers={}",
    ...CODEX_DISABLED_FEATURES.flatMap((feature) => ["--disable", feature]),
  ];
}

function declineServerRequest(id: number | string, method: string): string {
  if (method === "item/commandExecution/requestApproval" || method === "item/fileChange/requestApproval") {
    return `${JSON.stringify({ jsonrpc: "2.0", id, result: { decision: "decline" } })}\n`;
  }
  if (method === "applyPatchApproval" || method === "execCommandApproval") {
    return `${JSON.stringify({ jsonrpc: "2.0", id, result: { decision: "denied" } })}\n`;
  }
  if (method === "mcpServer/elicitation/request") {
    return `${JSON.stringify({ jsonrpc: "2.0", id, result: { action: "decline" } })}\n`;
  }
  if (method === "item/permissions/requestApproval") {
    return `${JSON.stringify({ jsonrpc: "2.0", id, result: { permissions: {} } })}\n`;
  }
  if (method === "item/tool/call") {
    return `${JSON.stringify({ jsonrpc: "2.0", id, result: { success: false, contentItems: [] } })}\n`;
  }
  return `${JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32601, message: "Refused in read-only mode" } })}\n`;
}

export function buildCodexInitializeLine(): string {
  return `${JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { clientInfo: { name: "synapse-local", version: "0.1.0" } },
  })}\n`;
}

export function createCodexAppServerHandler(
  request: Pick<ProviderReplyRequest, "model" | "prompt" | "sessionId" | "systemPrompt" | "workingDirectory">,
): (line: string, sendToStdin: (text: string) => void, closeStdin: () => void) => void {
  return (line, sendToStdin, closeStdin) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line) as {
      id?: unknown;
      method?: unknown;
      error?: unknown;
      result?: { thread?: { id?: unknown } };
      params?: { willRetry?: unknown };
    };

    if (typeof msg.id === "number" && msg.error) {
      closeStdin();
      return;
    }

    // Refuse any server-initiated approval, permission, elicitation, or tool request.
    if ((typeof msg.id === "number" || typeof msg.id === "string") && typeof msg.method === "string") {
      sendToStdin(declineServerRequest(msg.id, msg.method));
      return;
    }

    if (msg.id === 1) {
      const threadMethod = request.sessionId ? "thread/resume" : "thread/start";
      const threadParams = {
        ...(request.sessionId ? { threadId: request.sessionId } : {}),
        ...(request.workingDirectory ? { cwd: request.workingDirectory } : {}),
        model: request.model,
        sandbox: "read-only",
        approvalPolicy: "untrusted",
        ...(request.systemPrompt && !request.sessionId ? { developerInstructions: request.systemPrompt } : {}),
      };
      sendToStdin(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: threadMethod, params: threadParams })}\n`);
      return;
    }

    if (msg.id === 2) {
      const threadId = typeof msg.result?.thread?.id === "string" ? msg.result.thread.id : request.sessionId;
      sendToStdin(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "turn/start",
          params: {
            threadId,
            model: request.model,
            input: [{ type: "text", text: request.prompt }],
          },
        })}\n`,
      );
      return;
    }

    if (msg.method === "turn/completed" || (msg.method === "error" && msg.params?.willRetry === false)) {
      closeStdin();
    }
  };
}

/** Streams word-by-word replies from the signed-in Codex CLI via `app-server --stdio` in read-only mode. */
export function streamCodexReply(request: ProviderReplyRequest): AsyncGenerator<ProviderReplyEvent> {
  return runStreamingProviderCli({
    providerName: "Codex",
    logPrefix: "CodexReply",
    command: request.command ?? "codex",
    args: buildCodexArgs(),
    stdinText: buildCodexInitializeLine(),
    onRawLine: createCodexAppServerHandler(request),
    workingDirectory: request.workingDirectory,
    sessionId: request.sessionId,
    signal: request.signal,
    parseLine: parseCodexStreamLine,
    logContext: { provider: "codex", model: request.model, resumed: Boolean(request.sessionId) },
  });
}
