import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { getSharedWorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { EMPTY_CANVAS, readSavedCanvas } from "@/lib/workspace/canvas-state";

/** The page reads a workspace session's canvas when voice mode opens, so boxes survive reloads and restarts. */
export async function GET(request: Request) {
  const refusal = refuseCrossSiteRequest(request, "WorkspaceCanvas");
  if (refusal) return refusal;
  const session = new URL(request.url).searchParams.get("session") ?? "";
  if (!session || session.length > 200) return Response.json({ error: "session is required." }, { status: 400 });
  const store = getSharedWorkspaceSessionStore();
  await store.ensureCanvasLoaded(session);
  return Response.json({ canvas: store.getState(session).canvas ?? EMPTY_CANVAS });
}

/**
 * Clears a session's canvas (and its saved file, and the undo point): a fresh screen for the next lesson or a test run.
 * An open voice screen only hears canvas changes during a turn, so it shows the empty canvas when next opened.
 */
export async function DELETE(request: Request) {
  const refusal = refuseCrossSiteRequest(request, "WorkspaceCanvas");
  if (refusal) return refusal;
  const session = new URL(request.url).searchParams.get("session") ?? "";
  if (!session || session.length > 200) return Response.json({ error: "session is required." }, { status: 400 });
  const store = getSharedWorkspaceSessionStore();
  await store.ensureCanvasLoaded(session);
  store.applyCommand(session, { type: "set_canvas", canvas: EMPTY_CANVAS, history: "clear" });
  console.info("[WorkspaceCanvas] cleared", { session });
  return Response.json({ canvas: EMPTY_CANVAS });
}

/**
 * Replaces a session's canvas with a saved one (`{canvas}`), checked like a canvas read from disk: malformed boxes are
 * dropped. Lets a test run or a future "open saved lesson" set up the screen without a model turn.
 */
export async function PUT(request: Request) {
  const refusal = refuseCrossSiteRequest(request, "WorkspaceCanvas");
  if (refusal) return refusal;
  const session = new URL(request.url).searchParams.get("session") ?? "";
  if (!session || session.length > 200) return Response.json({ error: "session is required." }, { status: 400 });
  const body = (await request.json().catch(() => null)) as { canvas?: unknown } | null;
  if (!body || typeof body.canvas !== "object" || body.canvas === null) return Response.json({ error: "Send {canvas: {grid, elements}}." }, { status: 400 });
  const canvas = readSavedCanvas(body.canvas);
  const store = getSharedWorkspaceSessionStore();
  await store.ensureCanvasLoaded(session);
  store.applyCommand(session, { type: "set_canvas", canvas, history: "clear" });
  console.info("[WorkspaceCanvas] replaced", { session, elements: canvas.elements.length });
  return Response.json({ canvas });
}
