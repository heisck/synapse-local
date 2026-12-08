import type { WorkspaceUiState } from "../tools/workspace-tools";
import type { StreamProviderReplyInput } from "../providers/stream-provider-reply";

const MAX_PROMPT_CHARS = 100_000;
// No leading "-" or "..": these go to the CLI as argument values and must never look like flags or path traversal.
const SAFE_ARGUMENT_VALUE = /^[A-Za-z0-9][\w.:/-]{0,99}$/;

function isSafeArgumentValue(value: unknown): value is string {
  return typeof value === "string" && SAFE_ARGUMENT_VALUE.test(value) && !value.includes("..");
}

/** Returns the checked request, or a message saying what is wrong with the body. */
export function parseConversationRequest(body: unknown): StreamProviderReplyInput | string {
  if (!body || typeof body !== "object") return "Body must be a JSON object.";
  const { providerId, model, prompt, sessionId, workspaceTools, workspaceSessionKey, quizAfterTopic, role } = body as Record<string, unknown>;
  if (typeof providerId !== "string" || !providerId) return "providerId is required.";
  if (!isSafeArgumentValue(model)) return "model must be a model name like \"haiku\".";
  if (typeof prompt !== "string" || !prompt.trim()) return "prompt is required.";
  if (prompt.length > MAX_PROMPT_CHARS) return `prompt is longer than ${MAX_PROMPT_CHARS} characters.`;
  if (sessionId !== undefined && !isSafeArgumentValue(sessionId)) return "sessionId is not valid.";
  if (workspaceSessionKey !== undefined && !isSafeArgumentValue(workspaceSessionKey)) {
    return "workspaceSessionKey is not valid.";
  }
  if (quizAfterTopic !== undefined && typeof quizAfterTopic !== "boolean") return "quizAfterTopic must be true or false.";
  if (role !== undefined && role !== "talker") return "role must be \"talker\" or left out.";
  const view = (body as Record<string, unknown>).workspaceView;
  let workspaceView: Pick<WorkspaceUiState, "workstationId" | "page" | "mode" | "zoom" | "viewerVisible"> | undefined;
  if (view !== undefined) {
    if (!view || typeof view !== "object") return "Invalid workspace view.";
    const { workstationId, page, mode, zoom, viewerVisible } = view as Record<string, unknown>;
    if (!isSafeArgumentValue(workstationId) || typeof page !== "number" || !Number.isSafeInteger(page) || page < 1 ||
        (mode !== "fit" && mode !== "fill" && mode !== "cover") || typeof zoom !== "number" || !Number.isFinite(zoom) ||
        zoom < 1 || zoom > 4 || typeof viewerVisible !== "boolean") return "Invalid workspace view.";
    workspaceView = { workstationId, page, mode, zoom, viewerVisible };
  }
  return {
    ...(workspaceView ? { workspaceView } : {}),
    providerId,
    model,
    prompt,
    ...(sessionId ? { sessionId } : {}),
    ...(workspaceTools === true ? { workspaceTools: true } : {}),
    ...(workspaceSessionKey ? { workspaceSessionKey } : {}),
    ...(typeof quizAfterTopic === "boolean" ? { quizAfterTopic } : {}),
    ...(role === "talker" ? { role } : {}),
  };
}
