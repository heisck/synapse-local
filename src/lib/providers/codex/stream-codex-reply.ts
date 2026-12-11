import { toCodexDynamicTools } from "../../tools/provider-tool-adapters";
import type { ProviderReplyEvent, ProviderReplyRequest } from "../provider-reply-stream-types";
import { fingerprintWarmWorkerSetup, runWarmProviderCliTurn, type WarmCliWorker } from "../warm-provider-cli";
import { parseCodexStreamLine } from "./parse-codex-stream-line";
import { buildCodexMcpServersOffArgs, listCodexMcpServerNames } from "./list-codex-mcp-servers-to-turn-off";

// The model keeps its built-in web search, image viewing and image generation. Off, because each can read any local
// file, including ~/.codex/auth.json (AGENTS.md §8), whatever the read-only sandbox says: the shell (`cat`), the
// browsers (`file://`) and computer use (drives the desktop). The rest load the user's own hooks, plugins, apps and
// skills, which a Synapse session ignores. Memories off: Codex's memory jobs read past conversations, Synapse's
// included, and spend the user's model calls writing them into their own Codex memory, mid-lesson (2026-12-09 debug
// log: "Phase 1 job" for older threads inside our warm process); and a lesson should not be steered by coding memories.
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
  "memories",
] as const;

/**
 * Leads a board turn's base instructions. Codex's own prompt, which those replace, carried its persistence rule; without
 * it gpt-6-luna said "try this quick check" and ended the turn in 6 of 8 quiz runs. Wording after OpenAI's Codex guide.
 * Codex's catalog gives gpt-6-luna `tool_mode: "code_mode_only"`: it reaches our tools only by writing a script for
 * `exec`. On 2026-12-09, 56 of luna's scripts failed to parse on an unbalanced bracket (55 of 685 scripts across
 * models), and 11 conversations never recovered, leaving the board empty (decision 37).
 */
export const CODEX_BOARD_TURN_RULES = [
  "You are a tutor in a live voice teaching app with a screen of boxes, not a coding assistant: a question about code is taught on the screen like any other.",
  "Persist until the learner's request is fully handled within the current turn. When your words say something is or will be on screen (a lab, a picture, a quiz), the tool call that puts it there comes before you finish; never end a turn on a promise.",
  "Checking what the learner knows is a quiz box (put_elements, kind quiz), never a question asked only in words.",
  "When you call the tools from a script (exec), build each element as its own const and pass the list: const lab = {...}; const quiz = {...}; text(await tools.put_elements({ columns: 2, rows: 1, elements: [lab, quiz] })). Inside a ui element, build each part as its own const too (const preview = {...}; const red = {...}; then elements: { main, preview, red }). One long nested literal is easy to leave a bracket open in. In script strings a line break is \\n with one backslash; only LaTeX doubles it (\\\\frac). If the script fails with a SyntaxError, find the bracket that is open or extra and rewrite that element; never send the same script again.",
].join(" ");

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
  effort?: "low" | "medium",
): string {
  return `${JSON.stringify({
    jsonrpc: "2.0",
    id,
    method: "turn/start",
    params: {
      threadId,
      model,
      ...(effort ? { effort } : {}),
      input: [{ type: "text", text: prompt }],
    },
  })}\n`;
}

/**
 * Board turns at medium (decision 27): at low, gpt-6-luna more often said it would show something and ended the turn.
 * The talker builds nothing, so it speaks at low; other turns keep the CLI's default.
 * The builder (phase 8 decision 11) never speaks and only writes the planned parts, so it runs at low: at medium,
 * gpt-6-luna took 20-34 s for one box and no part was built by the time the voice reached it (p4l eval, 2026-12-11).
 */
export function codexTurnEffort(request: Pick<ProviderReplyRequest, "workspaceTools" | "talker" | "toolRole">): "low" | "medium" | undefined {
  if (request.toolRole === "builder") return "low";
  if (request.workspaceTools) return "medium";
  return request.talker ? "low" : undefined;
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

/** What `thread/start` (no session) or `thread/resume` (with one) sends; a spare thread uses the same as a new one. */
export function buildCodexThreadParams(
  request: Pick<ProviderReplyRequest, "model" | "sessionId" | "systemPrompt" | "workingDirectory" | "workspaceTools" | "toolRole">,
): Record<string, unknown> {
  const includeInstructions = Boolean(request.systemPrompt && (!request.sessionId || request.workspaceTools));
  return {
    ...(request.sessionId ? { threadId: request.sessionId } : {}),
    ...(request.workingDirectory ? { cwd: request.workingDirectory } : {}),
    model: request.model,
    sandbox: "read-only",
    approvalPolicy: "untrusted",
    // Board turns replace Codex's own coding-agent prompt (decision 28): under it, gpt-6-luna answered "how do I
    // add padding in CSS?" as a coding question, code in the reply and nothing drawn, in 4 of 8 runs.
    ...(includeInstructions
      ? request.workspaceTools
        ? { baseInstructions: `${CODEX_BOARD_TURN_RULES}\n\n${request.systemPrompt}` }
        : { developerInstructions: request.systemPrompt }
      : {}),
    ...(request.workspaceTools && !request.sessionId ? { dynamicTools: toCodexDynamicTools(request.toolRole) } : {}),
  };
}

const SPARE_THREAD_ID = "synapse-spare-thread";

/**
 * Keeps one new conversation open ahead in a warm Codex process (decision 30). Codex connects to OpenAI and warms the
 * model up when a thread starts, and the first turn waits for that: 2.1–4.3 s alone, 4.4–17.8 s during evals, against
 * 30–80 ms for a turn on a thread already open (2026-12-09). So once this turn's prompt is accepted, the same process
 * opens a spare thread with this key's settings; the next new conversation takes it (`runWarmProviderCliTurn`).
 * Returns true for lines about the spare, which are not this turn's and must not reach its handler or parser: an error
 * while the spare warms up must not end the learner's turn.
 */
export function keepCodexSpareThread(
  line: string,
  worker: Pick<WarmCliWorker, "sessionId" | "spareSessionId" | "spareRequested" | "sendToStdin">,
  request: Parameters<typeof buildCodexThreadParams>[0],
): boolean {
  if (line.includes(`"${SPARE_THREAD_ID}"`)) {
    worker.spareRequested = false;
    let msg: { result?: { thread?: { id?: unknown } }; error?: { message?: unknown } } = {};
    try {
      msg = JSON.parse(line);
    } catch {
      // A line that only quotes the id in some text; not the reply.
    }
    const id = msg.result?.thread?.id;
    if (typeof id === "string") worker.spareSessionId = id;
    else console.warn("[CodexReply] could not open a spare conversation", { model: request.model, error: String(msg.error?.message ?? line.slice(0, 200)) });
    return true;
  }
  const threadId = /"threadId":"([^"]+)"/.exec(line)?.[1];
  if (threadId && worker.sessionId && threadId !== worker.sessionId) return true;
  const accepted = line.includes('"method":"item/started"') && line.includes('"type":"userMessage"');
  if (accepted && !worker.spareSessionId && !worker.spareRequested) {
    worker.spareRequested = true;
    const params = buildCodexThreadParams({ ...request, sessionId: undefined });
    worker.sendToStdin(`${JSON.stringify({ jsonrpc: "2.0", id: SPARE_THREAD_ID, method: "thread/start", params })}\n`);
  }
  return false;
}

export function createCodexAppServerHandler(
  request: Pick<
    ProviderReplyRequest,
    "model" | "prompt" | "sessionId" | "systemPrompt" | "workingDirectory" | "workspaceTools" | "talker" | "onToolCall"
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
      params?: { willRetry?: unknown; error?: { message?: unknown; additionalDetails?: unknown }; tool?: unknown; arguments?: unknown; threadId?: unknown; turnId?: unknown };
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
      sendToStdin(`${JSON.stringify({ jsonrpc: "2.0", id: 2, method: threadMethod, params: buildCodexThreadParams(request) })}\n`);
      return;
    }

    if (msg.id === 2) {
      const threadId = typeof msg.result?.thread?.id === "string" ? msg.result.thread.id : request.sessionId;
      sendToStdin(buildCodexTurnStartLine(3, threadId, request.model, request.prompt, codexTurnEffort(request)));
      return;
    }

    if (msg.method === "error" && msg.params?.willRetry === true) {
      // Codex retries its own model call; log it so a slow turn shows why (2026-12-09: a quiz turn went silent 115 s).
      const message = typeof msg.params.error?.message === "string" ? msg.params.error.message.slice(0, 200) : "none";
      // The cause, e.g. "stream disconnected before completion: failed to lookup address information" (a DNS failure).
      const details = typeof msg.params.error?.additionalDetails === "string" ? msg.params.error.additionalDetails.slice(0, 200) : undefined;
      console.warn("[CodexReply] Codex is retrying the model call", { provider: "codex", model: request.model, message, ...(details ? { details } : {}) });
      return;
    }

    if ((!keepWarm && msg.method === "turn/completed") || (msg.method === "error" && msg.params?.willRetry === false)) {
      closeStdin();
    }
  };
}

/**
 * Logs when Codex has the conversation ready, when it accepts the prompt and when the model first answers (AGENTS.md
 * §5). A turn that goes silent then shows whether Codex itself hung (no "prompt accepted", e.g. its model refresh
 * timing out) or the model did. After the 2026-12-09 reboot a warm worker took 4.4–17.8 s to accept the prompt;
 * "conversation ready" splits that into setting up the thread and starting the turn.
 */
export function createCodexProgressLogger(context: Record<string, unknown>, now = Date.now): (line: string) => void {
  const startedAt = now();
  let ready = false;
  let accepted = false;
  let answered = false;
  return (line) => {
    if (answered) return;
    if (!ready && line.includes('"thread"') && /"id":2[,}]/.test(line) && line.includes('"result"')) {
      ready = true;
      console.info("[CodexReply] conversation ready", { ...context, afterMs: now() - startedAt });
      return;
    }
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

/**
 * Logs each finished model message with its phase ("commentary": more is coming, "final_answer": the turn ends) and
 * its length. Luna sometimes said "let's change it live", then ended the turn with no tool call (2026-12-09 round 4),
 * and OpenAI's Codex guide ties early stops to how messages are phased; this shows which phase the model gave.
 */
export function logCodexMessageDone(line: string, context: Record<string, unknown>): void {
  if (!line.includes('"method":"item/completed"') || !line.includes('"type":"agentMessage"')) return;
  let item: { text?: unknown; phase?: unknown } | undefined;
  try {
    item = (JSON.parse(line) as { params?: { item?: { text?: unknown; phase?: unknown } } }).params?.item;
  } catch {
    return;
  }
  console.info("[CodexReply] message done", { ...context, phase: typeof item?.phase === "string" ? item.phase : "none", chars: typeof item?.text === "string" ? item.text.length : 0 });
}

/**
 * Codex's first model output for a turn: reasoning, a message, a tool call or the moderation notice. The user's own
 * message item is Codex accepting the prompt, not the model. The spare thread never runs a turn, so its lines (which
 * reach this check before onRawLine skips them) are never model output.
 */
export function isCodexModelResponse(line: string): boolean {
  if (line.includes('"method":"turn/moderationMetadata"') || line.includes('"method":"item/agentMessage/delta"')) return true;
  return line.includes('"method":"item/started"') && !line.includes('"type":"userMessage"');
}

/**
 * A Codex turn with no model output after this long is retried once on a fresh CLI (decision 36). Measured first output
 * over 26 luna turns: median 7.4 s, p90 23.5 s, max 46.5 s; the page drops a turn at 120 s, so 60 s leaves the retry time.
 */
export const CODEX_FIRST_RESPONSE_TIMEOUT_MS = 60_000;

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
    argsForNewCli: async () => buildCodexMcpServersOffArgs(await listCodexMcpServerNames(command, request.workingDirectory)),
    key: `${command}\0${request.model}\0${request.workingDirectory ?? ""}\0${request.workspaceTools ? `tools${request.toolRole ? `:${request.toolRole}` : ""}` : ""}\0${fingerprintWarmWorkerSetup(request.systemPrompt)}`,
    workingDirectory: request.workingDirectory,
    sessionId: request.sessionId,
    initialStdin: buildCodexInitializeLine(Boolean(request.workspaceTools)),
    reuseStdin: (worker) =>
      buildCodexTurnStartLine(worker.nextRequestId++, worker.sessionId ?? request.sessionId, request.model, request.prompt, codexTurnEffort(request)),
    isModelResponse: isCodexModelResponse,
    firstResponseTimeoutMs: CODEX_FIRST_RESPONSE_TIMEOUT_MS,
    // Only the spare's own reply is taken while idle; any other late line is left for the next turn to skip or read.
    onWaitingLine: (line, worker) => line.includes(`"${SPARE_THREAD_ID}"`) && keepCodexSpareThread(line, worker, request),
    onRawLine: (line, worker, abortTurn) => {
      if (keepCodexSpareThread(line, worker, request)) return true;
      logProgress(line);
      logCodexMessageDone(line, { provider: "codex", model: request.model });
      handler(line, worker.sendToStdin, abortTurn);
    },
    signal: request.signal,
    parseLine: parseCodexStreamLine,
    logContext: { provider: "codex", model: request.model, resumed: Boolean(request.sessionId) },
  });
}
