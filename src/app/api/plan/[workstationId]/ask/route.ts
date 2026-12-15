import { randomUUID } from "node:crypto";
import { noteHowLearnerAnswered } from "@/lib/conversation/note-how-learner-answered";
import { getSharedPageCache } from "@/lib/documents/page-cache";
import { serverSentEventsResponse } from "@/lib/http/server-sent-events-response";
import { isProviderId } from "@/lib/providers/detect-installed-provider-clis";
import { streamProviderReply } from "@/lib/providers/stream-provider-reply";
import { getSharedWorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { LEARNER_INPUT_NOTE } from "@/lib/tools/workspace-tools";
import { getSharedWorkstationStore } from "@/lib/workstations/workstation-store";
import { EMPTY_CANVAS } from "@/lib/workspace/canvas-state";

const ASK_CANVAS_SYSTEM_PROMPT = [
  "PLAN FULL-SCREEN ANSWER MODE (LIVE INTERACTIVE CANVAS + BOTTOM EXPLANATION STRIP).",
  "Answer the learner's typed or spoken question in the context of their current step. No greeting.",
  LEARNER_INPUT_NOTE,
  "This view retains the final canvas. Show all steps of the answer there. Use a widget with numbered data-scene reveals for a sequence, giving each scene its own data-scene-note explaining why it follows. The learner controls Next and Back. Do not auto-advance or cue scenes yourself.",
  "Use the [Now:] dimensions and repair any fix verdict. Keep the bottom explanation brief and suitable for optional narration.",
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
  // From the input the learner used, never from the text (decision 14); an older page sends none and gets no note.
  const via = body?.via === "speech" || body?.via === "keyboard" ? body.via : null;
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
  const studying = { name: workstation.name, page: pages[0] ?? workstation.currentPage };
  promptParts.push(`Learner question: ${via ? noteHowLearnerAnswered(question, via, studying) : question}`);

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
  sessionStore.startReply(sessionKey);

  return serverSentEventsResponse(request, async (send, signal) => {
    const unsubscribe = sessionStore.subscribe(sessionKey, (command) => send("tool", command));
    try {
      for await (const ev of streamProviderReply({
        providerId,
        model,
        systemPrompt: ASK_CANVAS_SYSTEM_PROMPT,
        prompt: promptParts.join("\n\n"),
        workspaceTools: true,
        reader: true,
        workspaceSessionKey: sessionKey,
        board,
        apiBaseUrl,
        signal,
      })) {
        if (ev.type === "text-delta") {
          // Counted like the voice route's text, so a cue can tell whether the answer said anything before it.
          sessionStore.noteSpokenText(sessionKey, ev.text.length);
          send("text", { text: ev.text });
        }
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
