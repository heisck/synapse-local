import { loadProviderCommands } from "../settings/provider-command-settings";
import { antigravityWorkspaceDirectory, buildMcpServerConfig, geminiCliWorkspaceDirectory, writeEphemeralMcpConfig } from "../tools/provider-tool-adapters";
import { createServerToolExecutionDeps } from "../tools/server-tool-deps";
import { getSharedWorkspaceSessionStore } from "../tools/workspace-session-store";
import { buildBuilderSystemPrompt, buildTalkerSystemPrompt, buildVoiceSystemPrompt, buildWorkspaceSystemPrompt, describeToolsForGenericCaller, describeWorkspaceNow, executeWorkspaceTool, type BoardSize } from "../tools/workspace-tools";
import { getSharedWorkstationStore } from "../workstations/workstation-store";
import { syncSlideElement } from "../workspace/canvas-state";
import { streamAntigravityReply } from "./antigravity/stream-antigravity-reply";
import { streamClaudeCodeReply } from "./claude-code/stream-claude-code-reply";
import { streamCodexReply } from "./codex/stream-codex-reply";
import { streamGeminiCliReply } from "./gemini-cli/stream-gemini-cli-reply";
import { findProviderCli, resolveProviderCommand, type ProviderId } from "./detect-installed-provider-clis";
import { getProviderWorkingDirectory } from "./get-provider-working-directory";
import { describeAvailableModels, listProviderModels } from "./list-provider-models";
import { askAgainWhenScreenPromiseUnkept } from "./ask-again-when-screen-promise-unkept";
import { dropEchoedNowMarker } from "./drop-echoed-now-marker";
import { ProviderReplyError, type ProviderReplyEvent, type ProviderReplyRequest } from "./provider-reply-stream-types";

import type { WorkspaceUiState } from "../tools/workspace-tools";
import type { CanvasElementKind } from "../workspace/canvas-state";

/** Boxes the learner works with; a reply sending them to "the slider" may mean one of these (askAgainWhenScreenPromiseUnkept). */
const INTERACTIVE_KINDS: ReadonlySet<CanvasElementKind> = new Set(["ui", "widget", "quiz"]);

export interface StreamProviderReplyInput extends Omit<ProviderReplyRequest, "command" | "workingDirectory"> {
  providerId: string;
  apiBaseUrl?: string;
  /** Where the learner is in the document, and the board's size in CSS pixels (left out by older pages). */
  workspaceView?: Pick<WorkspaceUiState, "workstationId" | "page" | "mode" | "zoom" | "viewerVisible" | "slidesHiddenByLearner"> & { board?: BoardSize };
  /**
   * The board as measured when this request was sent, for its [Now:] only, never stored: the builder sends no
   * workspaceView (it must not move the learner's place), so it planned for a board it was never told (p4g).
   */
  board?: BoardSize;
  /** The learner's "Offer a quiz after each topic" setting; off when the page doesn't say (decision 40). */
  quizAfterTopic?: boolean;
  /**
   * "talker" (decision 16): answer aloud fast with no screen tools, ending with a <brief> for the builder. The talker
   * still sees the document and the screen. "voice" and "builder" (phase 8 decision 11): the voice talks and plans
   * parts while a builder session of the same model builds them. Leave out for the one-model turn that talks and builds.
   */
  role?: "talker" | "voice" | "builder";
}

const ADAPTERS: Partial<Record<ProviderId, (request: ProviderReplyRequest) => AsyncGenerator<ProviderReplyEvent>>> = {
  "claude-code": streamClaudeCodeReply,
  antigravity: streamAntigravityReply,
  codex: streamCodexReply,
  "gemini-cli": streamGeminiCliReply,
};

/**
 * Picks the provider's adapter, starts it with the user's saved command in an empty folder, and checks the model:
 * - a provider that lists its models (Antigravity) rejects an unknown model before starting;
 * - otherwise, a failure before any text, for a model not in the known list, gets the list appended.
 */
export async function* streamProviderReply(input: StreamProviderReplyInput, settingsPath?: string): AsyncGenerator<ProviderReplyEvent> {
  const { providerId, apiBaseUrl, workspaceView: view, board: boardNow, quizAfterTopic, role, ...request } = input;
  // The board size goes into this turn's [Now:] only; the rest is the learner's place in the document, kept per session.
  const { board: viewBoard, ...place } = view ?? {};
  const board = boardNow ?? viewBoard;
  const workspaceView = view ? (place as Omit<NonNullable<typeof view>, "board">) : undefined;
  const cli = findProviderCli(providerId);
  if (!cli) throw new ProviderReplyError(`Unknown provider "${providerId}".`);
  const adapter = ADAPTERS[cli.id];
  if (!adapter) throw new ProviderReplyError(`${cli.displayName} is not supported yet.`);

  const command = resolveProviderCommand(cli.id, await loadProviderCommands(settingsPath));
  const modelList = await listProviderModels(cli.id, command);
  const isKnownModel = modelList?.models.some((model) => model.id === request.model) ?? true;

  if (modelList?.source === "cli" && !isKnownModel) {
    console.warn("[ProviderReply] rejected unknown model before starting", { providerId, model: request.model });
    throw new ProviderReplyError(`${cli.displayName} has no model "${request.model}". ${describeAvailableModels(modelList)}`);
  }

  const toolRole = role === "voice" || role === "builder" ? role : undefined;
  let enrichedRequest: ProviderReplyRequest = { ...request, ...(toolRole ? { toolRole } : {}) };
  const sessionStore = getSharedWorkspaceSessionStore();
  const sessionKey = request.workspaceSessionKey || "default";
  if (request.workspaceTools) {
    const wsStore = getSharedWorkstationStore();
    const activeWs = await wsStore.getActive();
    if (workspaceView && activeWs?.id !== workspaceView.workstationId) throw new ProviderReplyError("The active workstation changed. Reopen the document to continue.");
    await sessionStore.ensureCanvasLoaded(sessionKey);
    const before = sessionStore.getState(sessionKey);
    // The user changed page, sizing or zoom since the last turn, so an old pan or focus no longer applies.
    const moved = workspaceView && (before.page !== workspaceView.page || before.mode !== workspaceView.mode || before.zoom !== workspaceView.zoom);
    let uiState = workspaceView
      ? sessionStore.syncContext(sessionKey, moved ? { ...workspaceView, panX: 0, panY: 0, focusElementId: null, focusBox: null } : workspaceView)
      : before;
    // Slides the learner turned off leave the board too, as the page already shows it, so the model plans without them.
    if (uiState.slidesHiddenByLearner && uiState.canvas) {
      const withoutSlide = syncSlideElement(uiState.canvas, false);
      if (withoutSlide !== uiState.canvas) uiState = sessionStore.syncContext(sessionKey, { canvas: withoutSlide });
    }
    const teaching = { quizAfterTopic: quizAfterTopic ?? false };
    // What is on screen goes with the message, so a reused CLI process never works from an old screen.
    enrichedRequest = { ...enrichedRequest, prompt: `${describeWorkspaceNow(activeWs, uiState, board)}\n\n${request.prompt}` };
    if (role === "talker") {
      const talkerPrompt = [buildTalkerSystemPrompt(teaching), request.systemPrompt].filter(Boolean).join("\n\n");
      return yield* runAdapter({ ...enrichedRequest, workspaceTools: false, talker: true, systemPrompt: talkerPrompt });
    }
    // Each role has its own prompt (decision 11), which also keeps a voice's warm worker apart from a builder's.
    const rolePrompt = toolRole === "builder" ? buildBuilderSystemPrompt() : toolRole === "voice" ? buildVoiceSystemPrompt(teaching) : buildWorkspaceSystemPrompt(teaching);
    const systemPrompt = [rolePrompt, request.systemPrompt].filter(Boolean).join("\n\n");
    const baseUrl = apiBaseUrl || "http://127.0.0.1:3000";

    enrichedRequest = {
      ...enrichedRequest,
      // Antigravity's models reach MCP tools through a generic call_mcp_tool and see neither schemas nor descriptions.
      systemPrompt: cli.id === "antigravity" ? `${systemPrompt}\n\n${describeToolsForGenericCaller(toolRole)}` : systemPrompt,
      ...(cli.id === "codex"
        ? {
            // Codex calls run here, not through /api/tools/execute, so they log the same line as Claude's (l9 eval:
            // a Luna lesson left no trace of its page turns or keep_teaching calls).
            onToolCall: async (name, args) => {
              const started = performance.now();
              const out = await executeWorkspaceTool(name, args, createServerToolExecutionDeps(sessionKey, request.signal, toolRole));
              console.info("[ToolExecute] done", {
                tool: name.slice(0, 60), ok: out.ok, durationMs: Number((performance.now() - started).toFixed(1)), provider: "codex", ...(toolRole ? { role: toolRole } : {}),
              });
              return out;
            },
          }
        : {}),
      ...(cli.id === "claude-code" ? { mcpConfigPath: await writeEphemeralMcpConfig(sessionKey, baseUrl, toolRole) } : {}),
      ...(cli.id === "antigravity" || cli.id === "gemini-cli" ? { mcpServers: await buildMcpServerConfig(sessionKey, baseUrl, toolRole) } : {}),
    };
  }

  if (!request.workspaceTools) return yield* runAdapter(enrichedRequest);
  // The builder is never heard, so it makes no spoken promise to keep; its parts are checked by the page (decision 11).
  if (toolRole === "builder") return yield* runAdapter(enrichedRequest);
  const boardRequest = enrichedRequest;
  return yield* askAgainWhenScreenPromiseUnkept(
    (followUp) => runAdapter(followUp ? { ...boardRequest, ...followUp } : boardRequest),
    () => sessionStore.countScreenChanges(sessionKey),
    { providerId, model: request.model },
    {
      boardHasInteractiveBox: () => (sessionStore.getState(sessionKey).canvas?.elements ?? []).some((element) => !element.hidden && INTERACTIVE_KINDS.has(element.kind)),
      signal: request.signal,
    },
  );

  async function* runAdapter(finalRequest: ProviderReplyRequest): AsyncGenerator<ProviderReplyEvent> {
    let sentText = false;
    try {
      // The voice and the builder of one session run at once with different tools, so each has its own folder.
      const folderKey = `${request.workspaceSessionKey || "default"}${toolRole ? `-${toolRole}` : ""}`;
      const workingDirectory = cli!.id === "gemini-cli"
        ? await geminiCliWorkspaceDirectory(folderKey, finalRequest.mcpServers)
        : cli!.id === "antigravity" && finalRequest.mcpServers
          ? await antigravityWorkspaceDirectory(folderKey, finalRequest.mcpServers)
          : await getProviderWorkingDirectory();
      for await (const event of dropEchoedNowMarker(adapter!({ ...finalRequest, command, workingDirectory }), { providerId, model: request.model })) {
        if (event.type === "text-delta") sentText = true;
        yield event;
      }
    } catch (error) {
      if (error instanceof ProviderReplyError && !sentText && modelList && !isKnownModel) {
        throw new ProviderReplyError(`${error.message} ${describeAvailableModels(modelList)}`, { cause: error });
      }
      throw error;
    }
  }
}
