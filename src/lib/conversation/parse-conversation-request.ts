import type { StreamProviderReplyInput } from "../providers/stream-provider-reply";

const MAX_PROMPT_CHARS = 100_000;
// No leading "-" or "..": these go to the CLI as argument values and must never look like flags or path traversal.
const SAFE_ARGUMENT_VALUE = /^[A-Za-z0-9][\w.:/-]{0,99}$/;

function isSafeArgumentValue(value: unknown): value is string {
  return typeof value === "string" && SAFE_ARGUMENT_VALUE.test(value) && !value.includes("..");
}

/** The board's measured size: optional, and refused when present but not two pixel sizes a screen could have. */
function readBoardSize(board: unknown): { width: number; height: number } | undefined | "invalid" {
  if (board === undefined) return undefined;
  const { width, height } = (board && typeof board === "object" ? board : {}) as Record<string, unknown>;
  const fits = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 1 && value <= 20_000;
  return fits(width) && fits(height) ? { width: Math.round(width), height: Math.round(height) } : "invalid";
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
  let workspaceView: StreamProviderReplyInput["workspaceView"];
  if (view !== undefined) {
    if (!view || typeof view !== "object") return "Invalid workspace view.";
    const { workstationId, page, mode, zoom, viewerVisible, slidesHiddenByLearner, board } = view as Record<string, unknown>;
    if (!isSafeArgumentValue(workstationId) || typeof page !== "number" || !Number.isSafeInteger(page) || page < 1 ||
        (mode !== "fit" && mode !== "fill" && mode !== "cover") || typeof zoom !== "number" || !Number.isFinite(zoom) ||
        zoom < 1 || zoom > 4 || typeof viewerVisible !== "boolean" ||
        (slidesHiddenByLearner !== undefined && typeof slidesHiddenByLearner !== "boolean")) return "Invalid workspace view.";
    const boardSize = readBoardSize(board);
    if (boardSize === "invalid") return "Invalid workspace view: board must be { width, height } in pixels.";
    workspaceView = { workstationId, page, mode, zoom, viewerVisible, slidesHiddenByLearner: slidesHiddenByLearner === true, ...(boardSize ? { board: boardSize } : {}) };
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
