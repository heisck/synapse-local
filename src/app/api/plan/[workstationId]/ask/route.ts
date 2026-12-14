import { randomUUID } from "node:crypto";
import { getSharedPageCache } from "@/lib/documents/page-cache";
import { serverSentEventsResponse } from "@/lib/http/server-sent-events-response";
import { isProviderId } from "@/lib/providers/detect-installed-provider-clis";
import { streamProviderReply } from "@/lib/providers/stream-provider-reply";
import { getSharedWorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { getSharedWorkstationStore } from "@/lib/workstations/workstation-store";
import { EMPTY_CANVAS } from "@/lib/workspace/canvas-state";

const ASK_CANVAS_SYSTEM_PROMPT = [
  "PLAN FULL-SCREEN ANSWER MODE (LIVE INTERACTIVE CANVAS + BOTTOM EXPLANATION STRIP).",
  "- The learner tapped the mascot mid-lesson and spoke a question. The full screen has switched to YOUR live answer canvas (with a top-right Switch button to return to the lesson).",
  "- Never greet, never talk about yourself, and never call `show_page`, `keep_teaching`, or `end_session`.",
  "- YOU HAVE THE FULL VIEWPORT CANVAS AND ALL VISUAL TOOLS (`put_elements`, `arrange_elements`, `find_images`, `find_videos`, `control_element`, `get_workspace_state`) with live browser measurement (`inspect_scene`).",
  "- USE THE FULL SCREEN CLEANLY: `[Now:]` reports the exact pixel rectangle of the learner's canvas. Use side-by-side columns when comparing or pairing a visual with a walkthrough/table/code/math box, and repair any overflow or clipping reported by `inspect_scene` immediately.",
  "- Use visuals (diagrams, charts, worked tables, code traces, equations, or animated `data-scene` widgets) whenever they make the answer click immediately; for a simple one-line factual question, a crisp equation/callout or concise text alone is fine.",
  "- For multi-step animations inside a `widget`, use `data-scene=\"1\"`, `data-scene=\"2\"` … (and optional `data-scene-note=\"...\"`) so the learner steps through scenes with the bottom `< | >` pill.",
  "- BOTTOM EXPLANATION STRIP: Your prose text appears in the clean reading strip directly beneath the canvas. Keep it crisp (2 to 4 clear sentences: everyday intuition first, then the exact concept/rule grounded in the active lesson).",
  "- CLEAN FORMATTING: Never use em-dashes (\"—\"), clause en-dashes (\"–\"), or decorative dash lines (\"---\"). Format math and fractions with KaTeX (`$...$` / `$$...$$`) and use `**bold**` cleanly.",
].join("\n");

/**
 * Streams a grounded, tool-enabled full-screen tutor answer for Plan Mode's inline mascot voice ask.
 * Supports full interactive component generation (`put_elements`, `arrange_elements`, `find_images`,
 * `find_videos`, `data-scene` animations) with live browser viewport measurement (`inspect_scene`).
 */
export async function POST(request: Request, context: { params: Promise<{ workstationId: string }> }) {

  const { workstationId } = await context.params;
  const wsStore = getSharedWorkstationStore();
  const workstation = await wsStore.getById(workstationId);
  if (!workstation) return Response.json({ error: "Workstation not found." }, { status: 404 });

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const providerId = body?.providerId;
  const model = typeof body?.model === "string" ? body.model.trim() : "";
  const question = typeof body?.question === "string" ? body.question.trim() : "";
  const lessonContext = typeof body?.lessonContext === "string" ? body.lessonContext.slice(0, 4_000) : "";
  const rawBoard = body?.board as { width?: unknown; height?: unknown } | undefined;
  const board =
    rawBoard && typeof rawBoard.width === "number" && typeof rawBoard.height === "number" && rawBoard.width > 0 && rawBoard.height > 0
      ? { width: Math.round(rawBoard.width), height: Math.round(rawBoard.height) }
      : undefined;
  const history = Array.isArray(body?.history)
    ? body.history
        .filter((m): m is { role: "user" | "assistant"; content: string } =>
          Boolean(m) && typeof m === "object" && ((m as Record<string, unknown>).role === "user" || (m as Record<string, unknown>).role === "assistant") && typeof (m as Record<string, unknown>).content === "string",
        )
        .slice(-8)
    : [];
  const pages = Array.isArray(body?.pages)
    ? body.pages.map((p) => Number(p)).filter((p) => Number.isInteger(p) && p >= 1 && p <= workstation.pageCount).slice(0, 4)
    : [];

  if (!isProviderId(providerId) || !model || !question) {
    return Response.json({ error: "providerId, model, and question are required." }, { status: 400 });
  }

  if (!workstation.active) {
    await wsStore.activate(workstation.id).catch((err: unknown) => {
      console.warn("[PlanAskRoute] could not activate the workstation; page tools may miss it", {
        workstationId: workstation.id,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  }

  const cache = getSharedPageCache();
  const excerpts: string[] = [];
  for (const p of pages) {
    const cached = await cache.get(workstation.fingerprint, p);
    if (cached?.rawText.trim()) {
      excerpts.push(cached.rawText.trim().slice(0, 900));
    }
  }

  const promptParts: string[] = [];
  if (lessonContext) {
    promptParts.push(`<current_lesson>\n${lessonContext}\n</current_lesson>`);
  }
  if (excerpts.length) {
    promptParts.push(`<reference_material>\n${excerpts.join("\n---\n")}\n</reference_material>`);
  }
  if (history.length) {
    promptParts.push(
      "<conversation>\n" +
        history.map((m) => `${m.role === "user" ? "Learner" : "Tutor"}: ${m.content.slice(0, 600)}`).join("\n") +
        "\n</conversation>",
    );
  }
  promptParts.push(`Learner question: ${question}`);

  const originUrl = new URL(request.url);
  const apiBaseUrl = `${originUrl.protocol}//${originUrl.host}`;
  const sessionKey = `plan-ask:${workstation.id}:${randomUUID().slice(0, 12)}`;
  const sessionStore = getSharedWorkspaceSessionStore();
  sessionStore.syncContext(sessionKey, {
    workstationId: workstation.id,
    canvas: EMPTY_CANVAS,
    viewerVisible: false,
    slidesHiddenByLearner: true,
    page: pages[0] ?? 1,
  });
  sessionStore.startReply(sessionKey, { keepPlan: false });

  return serverSentEventsResponse(request, async (send, signal) => {
    const unsubscribe = sessionStore.subscribe(sessionKey, (command) => send("tool", command), "voice");
    try {
      for await (const ev of streamProviderReply({
        providerId,
        model,
        systemPrompt: ASK_CANVAS_SYSTEM_PROMPT,
        prompt: promptParts.join("\n\n"),
        workspaceTools: true,
        workspaceSessionKey: sessionKey,
        board,
        apiBaseUrl,
        signal,
      })) {
        if (ev.type === "text-delta") send("text", { text: ev.text });
        if (ev.type === "done") send("done", { durationMs: ev.durationMs });
      }
    } catch (err) {
      if (!signal.aborted) {
        console.error("[PlanAskRoute] failed", { workstationId, providerId, model, error: err });
        send("error", { message: err instanceof Error ? err.message : "Could not get an answer." });
      }
    } finally {
      unsubscribe();
      sessionStore.deleteSession(sessionKey);
    }
  });
}
