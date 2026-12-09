import { toCodexDynamicTools } from "../../tools/provider-tool-adapters";
import type { ProviderReplyEvent, ProviderReplyRequest } from "../provider-reply-stream-types";
import { fingerprintWarmWorkerSetup, runWarmProviderCliTurn } from "../warm-provider-cli";
import { parseCodexStreamLine } from "./parse-codex-stream-line";

// The model keeps its built-in web search, image viewing and image generation. Off, because each can read any local
// file, including ~/.codex/auth.json (AGENTS.md §8), whatever the read-only sandbox says: the shell (`cat`), the
// browsers (`file://`) and computer use (drives the desktop). The rest load the user's own hooks, plugins, apps and
// skills, which a Synapse session ignores.
const CODEX_DISABLED_FEATURES = [
  "shell_tool",
  "unified_exec",
  "browser_use",
  "in_app_browser",
  "computer_use",
  "apps",
  "hooks",
  "plugins",
  "remote_plugin",
  "skill_search",
] as const;

/**
 * Starts `codex app-server --stdio` in read-only mode with the shell, browsers, computer use and the user's hooks,
 * plugins and apps disabled.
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

export function buildCodexInitializeLine(experimentalApi = false): string {
  return `${JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: {
      clientInfo: { name: "synapse-local", version: "0.1.0" },
      ...(experimentalApi ? { capabilities: { experimentalApi: true } } : {}),
    },
  })}\n`;
}

export function buildCodexTurnStartLine(
  id: number,
  threadId: string | undefined,
  model: string,
  prompt: string,
  workspaceTools = false,
): string {
  return `${JSON.stringify({
    jsonrpc: "2.0",
    id,
    method: "turn/start",
    params: {
      threadId,
      model,
      ...(workspaceTools ? { effort: "low" } : {}),
      input: [{ type: "text", text: prompt }],
    },
  })}\n`;
}

const PICTURES_STEER_ID = "synapse-pictures-";

/**
 * Codex (0.174) drops images in a dynamic tool's result: shown two attached pictures, gpt-6-luna described ones that were
 * not there, while the same picture in a user message was read down to its labels (2026-12-09). So a tool's pictures
 * are added to the running turn with `turn/steer`, the protocol's way to give a turn more user input, and labelled as
 * coming from Synapse, not the learner.
 */
export function buildPicturesSteerLine(callId: number | string, threadId: string, turnId: string, toolName: string, images: string[]): string {
  return `${JSON.stringify({
    jsonrpc: "2.0",
    id: `${PICTURES_STEER_ID}${callId}`,
    method: "turn/steer",
    params: {
      threadId,
      expectedTurnId: turnId,
      input: [
        { type: "text", text: `[From Synapse, not the learner: the ${images.length === 1 ? "picture" : `${images.length} pictures`} the ${toolName} tool returned${images.length > 1 ? ", picture 1 first" : ""}.]` },
        ...images.map((url) => ({ type: "image", url })),
      ],
    },
  })}\n`;
}

export function createCodexAppServerHandler(
  request: Pick<
    ProviderReplyRequest,
    "model" | "prompt" | "sessionId" | "systemPrompt" | "workingDirectory" | "workspaceTools" | "onToolCall"
  >,
  keepWarm = false,
): (line: string, sendToStdin: (text: string) => void, closeStdin: () => void) => void {
  return (line, sendToStdin, closeStdin) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line) as {
      id?: unknown;
      method?: unknown;
      error?: unknown;
      result?: { thread?: { id?: unknown } };
      params?: { willRetry?: unknown; tool?: unknown; arguments?: unknown; threadId?: unknown; turnId?: unknown };
    };

    if (typeof msg.id === "string" && msg.id.startsWith(PICTURES_STEER_ID) && msg.error) {
      console.warn("[Codex] could not add the tool's pictures to the turn", { error: JSON.stringify(msg.error).slice(0, 300) });
      return;
    }

    if (typeof msg.id === "number" && msg.error) {
      closeStdin();
      return;
    }

    if ((typeof msg.id === "number" || typeof msg.id === "string") && msg.method === "item/tool/call") {
      const toolName = typeof msg.params?.tool === "string" ? msg.params.tool : "";
      const onToolCall = request.onToolCall;
      if (request.workspaceTools && onToolCall && toolName) {
        const callId = msg.id;
        const { threadId, turnId } = msg.params ?? {};
        void onToolCall(toolName, msg.params?.arguments)
          .then((out) => {
            const images = [out.imageUrl, ...(out.imageUrls ?? [])].filter((url): url is string => Boolean(url));
            const steer = images.length && typeof threadId === "string" && typeof turnId === "string" ? buildPicturesSteerLine(callId, threadId, turnId, toolName, images) : null;
            // The pictures go first, so they are waiting when the tool result lets the model go on.
            if (steer) sendToStdin(steer);
            const text = steer ? { ...out.result, pictures: `${images.length} attached in the next message from Synapse, in order` } : out.result;
            sendToStdin(`${JSON.stringify({ jsonrpc: "2.0", id: callId, result: { success: out.ok, contentItems: [{ type: "inputText", text: JSON.stringify(text) }] } })}\n`);
          })
          .catch((err) => {
            sendToStdin(
              `${JSON.stringify({
                jsonrpc: "2.0",
                id: callId,
                result: {
                  success: false,
                  contentItems: [{ type: "inputText", text: JSON.stringify({ error: err instanceof Error ? err.message : String(err) }) }],
                },
              })}\n`,
            );
          });
        return;
      }
      sendToStdin(declineServerRequest(msg.id, msg.method));
      return;
    }

    // Refuse any other server-initiated approval, permission, or elicitation request.
    if ((typeof msg.id === "number" || typeof msg.id === "string") && typeof msg.method === "string") {
      sendToStdin(declineServerRequest(msg.id, msg.method));
      return;
    }

    if (msg.id === 1) {
      const threadMethod = request.sessionId ? "thread/resume" : "thread/start";
      const includeInstructions = Boolean(request.systemPrompt && (!request.sessionId || request.workspaceTools));
      const threadParams = {
        ...(request.sessionId ? { threadId: request.sessionId } : {}),
        ...(request.workingDirectory ? { cwd: request.workingDirectory } : {}),
        model: request.model,
        sandbox: "read-only",
        approvalPolicy: "untrusted",
        ...(includeInstructions ? { developerInstructions: request.systemPrompt } : {}),
        ...(request.workspaceTools && !request.sessionId ? { dynamicTools: toCodexDynamicTools() } : {}),
      };
      sendToStdin(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: threadMethod, params: threadParams })}\n`);
      return;
    }

    if (msg.id === 2) {
      const threadId = typeof msg.result?.thread?.id === "string" ? msg.result.thread.id : request.sessionId;
      sendToStdin(buildCodexTurnStartLine(3, threadId, request.model, request.prompt, request.workspaceTools));
      return;
    }

    if ((!keepWarm && msg.method === "turn/completed") || (msg.method === "error" && msg.params?.willRetry === false)) {
      closeStdin();
    }
  };
}

/**
 * Logs when Codex accepts the prompt and when the model first answers (AGENTS.md §5). A turn that goes silent then
 * shows whether Codex itself hung (no "prompt accepted", e.g. its model refresh timing out) or the model did.
 */
export function createCodexProgressLogger(context: Record<string, unknown>, now = Date.now): (line: string) => void {
  const startedAt = now();
  let accepted = false;
  let answered = false;
  return (line) => {
    if (answered) return;
    const isItem = line.includes('"method":"item/started"');
    if (!isItem && !line.includes('"method":"turn/moderationMetadata"')) return;
    if (isItem && line.includes('"type":"userMessage"')) {
      if (!accepted) console.info("[CodexReply] prompt accepted", { ...context, afterMs: now() - startedAt });
      accepted = true;
      return;
    }
    answered = true;
    console.info("[CodexReply] model started answering", { ...context, afterMs: now() - startedAt });
  };
}

/** Streams word-by-word replies from Codex via `app-server --stdio`, keeping the worker warm across turns. */
export function streamCodexReply(request: ProviderReplyRequest): AsyncGenerator<ProviderReplyEvent> {
  const command = request.command ?? "codex";
  const handler = createCodexAppServerHandler(request, true);
  const logProgress = createCodexProgressLogger({ provider: "codex", model: request.model });
  return runWarmProviderCliTurn({
    providerId: "codex",
    providerName: "Codex",
    logPrefix: "CodexReply",
    command,
    args: buildCodexArgs(),
    key: `${command}\0${request.model}\0${request.workingDirectory ?? ""}\0${request.workspaceTools ? "tools" : ""}\0${fingerprintWarmWorkerSetup(request.systemPrompt)}`,
    workingDirectory: request.workingDirectory,
    sessionId: request.sessionId,
    initialStdin: buildCodexInitializeLine(Boolean(request.workspaceTools)),
    reuseStdin: (worker) =>
      buildCodexTurnStartLine(worker.nextRequestId++, worker.sessionId ?? request.sessionId, request.model, request.prompt, request.workspaceTools),
    onRawLine: (line, worker, abortTurn) => {
      logProgress(line);
      handler(line, worker.sendToStdin, abortTurn);
    },
    signal: request.signal,
    parseLine: parseCodexStreamLine,
    logContext: { provider: "codex", model: request.model, resumed: Boolean(request.sessionId) },
  });
}
