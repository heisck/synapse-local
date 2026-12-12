import type { StreamProviderReplyInput } from "../providers/stream-provider-reply";
import type { BoardSize } from "../tools/workspace-tools";

const MAX_PROMPT_CHARS = 100_000;
// No leading "-" or "..": these go to the CLI as argument values and must never look like flags or path traversal.
const SAFE_ARGUMENT_VALUE = /^[A-Za-z0-9][\w.:/-]{0,99}$/;

function isSafeArgumentValue(value: unknown): value is string {
  return typeof value === "string" && SAFE_ARGUMENT_VALUE.test(value) && !value.includes("..");
}

const MAX_BOARD_BOXES = 24;
const BOX_ID = /^[\w-]{1,64}$/;

/**
 * The board's measured size and its boxes' sizes: optional, and refused when present but not pixel sizes a screen could
 * have. The ids are quoted to the model, so only plain box ids pass.
 */
function readBoardSize(board: unknown): BoardSize | undefined | "invalid" {
  if (board === undefined) return undefined;
  const { width, height, boxes } = (board && typeof board === "object" ? board : {}) as Record<string, unknown>;
  const fits = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 1 && value <= 20_000;
  if (!fits(width) || !fits(height)) return "invalid";
  if (boxes === undefined) return { width: Math.round(width), height: Math.round(height) };
  if (!Array.isArray(boxes) || boxes.length > MAX_BOARD_BOXES) return "invalid";
  const read = boxes.map((box) => {
    const { id, width: w, height: h } = (box && typeof box === "object" ? box : {}) as Record<string, unknown>;
    return typeof id === "string" && BOX_ID.test(id) && fits(w) && fits(h) ? { id, width: Math.round(w), height: Math.round(h) } : null;
  });
  if (read.some((box) => box === null)) return "invalid";
  return { width: Math.round(width), height: Math.round(height), boxes: read as NonNullable<BoardSize["boxes"]> };
}

/** A reply request, and what the route itself reads from it. */
export interface ConversationRequest extends StreamProviderReplyInput {
  /**
   * The page's next lesson reply in the same turn (phase 8 decision 13): the last reply's planned parts stay planned, so
   * a part the builder is still building is not refused as outside the plan (p11h eval).
   */
  continuesLesson?: boolean;
}

/** Returns the checked request, or a message saying what is wrong with the body. */
export function parseConversationRequest(body: unknown): ConversationRequest | string {
  if (!body || typeof body !== "object") return "Body must be a JSON object.";
  const { providerId, model, prompt, sessionId, workspaceTools, workspaceSessionKey, quizAfterTopic, role, continuesLesson, board } = body as Record<string, unknown>;
  if (typeof providerId !== "string" || !providerId) return "providerId is required.";
  if (!isSafeArgumentValue(model)) return "model must be a model name like \"haiku\".";
  if (typeof prompt !== "string" || !prompt.trim()) return "prompt is required.";
  if (prompt.length > MAX_PROMPT_CHARS) return `prompt is longer than ${MAX_PROMPT_CHARS} characters.`;
  if (sessionId !== undefined && !isSafeArgumentValue(sessionId)) return "sessionId is not valid.";
  if (workspaceSessionKey !== undefined && !isSafeArgumentValue(workspaceSessionKey)) {
    return "workspaceSessionKey is not valid.";
  }
  if (quizAfterTopic !== undefined && typeof quizAfterTopic !== "boolean") return "quizAfterTopic must be true or false.";
  if (role !== undefined && role !== "talker" && role !== "voice" && role !== "builder") return "role must be \"talker\", \"voice\", \"builder\" or left out.";
  if ((role === "voice" || role === "builder") && workspaceTools !== true) return "A voice or builder turn needs workspaceTools.";
  if (continuesLesson !== undefined && typeof continuesLesson !== "boolean") return "continuesLesson must be true or false.";
  const boardNow = readBoardSize(board);
  if (boardNow === "invalid") return "Invalid board: it must be { width, height, boxes? } in pixels.";
  const view = (body as Record<string, unknown>).workspaceView;
  let workspaceView: StreamProviderReplyInput["workspaceView"];
  if (view !== undefined) {
    if (!view || typeof view !== "object") return "Invalid workspace view.";
    const { workstationId, page, mode, zoom, viewerVisible, slidesHiddenByLearner, board: viewBoard } = view as Record<string, unknown>;
    if (!isSafeArgumentValue(workstationId) || typeof page !== "number" || !Number.isSafeInteger(page) || page < 1 ||
        (mode !== "fit" && mode !== "fill" && mode !== "cover") || typeof zoom !== "number" || !Number.isFinite(zoom) ||
        zoom < 1 || zoom > 4 || typeof viewerVisible !== "boolean" ||
        (slidesHiddenByLearner !== undefined && typeof slidesHiddenByLearner !== "boolean")) return "Invalid workspace view.";
    const boardSize = readBoardSize(viewBoard);
    if (boardSize === "invalid") return "Invalid workspace view: board must be { width, height } in pixels.";
    workspaceView = { workstationId, page, mode, zoom, viewerVisible, slidesHiddenByLearner: slidesHiddenByLearner === true, ...(boardSize ? { board: boardSize } : {}) };
  }
  return {
    ...(workspaceView ? { workspaceView } : {}),
    ...(boardNow ? { board: boardNow } : {}),
    providerId,
    model,
    prompt,
    ...(sessionId ? { sessionId } : {}),
    ...(workspaceTools === true ? { workspaceTools: true } : {}),
    ...(workspaceSessionKey ? { workspaceSessionKey } : {}),
    ...(typeof quizAfterTopic === "boolean" ? { quizAfterTopic } : {}),
    ...(role === "talker" || role === "voice" || role === "builder" ? { role } : {}),
    ...(continuesLesson === true ? { continuesLesson: true } : {}),
  };
}
