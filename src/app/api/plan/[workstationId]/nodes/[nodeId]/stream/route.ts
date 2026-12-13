import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { extractDocumentPages } from "@/lib/plan/extract-document-pages";
import { PlanScreenCapturer } from "@/lib/plan/plan-board-capture";
import { getSharedPlanStore } from "@/lib/plan/plan-store";
import { buildPlanBoardSystemPrompt, buildPlanBoardUserPrompt } from "@/lib/plan/plan-teaching-prompt";
import { listAllTrailNodes, type GeneratedNodeContent } from "@/lib/plan/plan-types";
import { PROVIDER_IDS, type ProviderId } from "@/lib/providers/detect-installed-provider-clis";
import { streamProviderReply } from "@/lib/providers/stream-provider-reply";
import { getSharedWorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { getSharedWorkstationStore } from "@/lib/workstations/workstation-store";
import { EMPTY_CANVAS } from "@/lib/workspace/canvas-state";

function sse(event: string, data: object): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function isProviderId(value: unknown): value is ProviderId {
  return typeof value === "string" && (PROVIDER_IDS as readonly string[]).includes(value);
}

/**
 * Streams a live, browser-measured Plan Mode level build using the EXACT same workspace tools
 * (`put_elements`, `arrange_elements`, `find_images`, `find_videos`, `control_element`, `inspect_scene`)
 * as Voice Mode. Captures every measured board + reading explanation and saves them to PlanStore on disk.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ workstationId: string; nodeId: string }> },
) {
  const refused = refuseCrossSiteRequest(request, "PlanNodeStreamRoute");
  if (refused) return refused;

  const { workstationId, nodeId } = await context.params;
  const wsStore = getSharedWorkstationStore();
  const workstation = await wsStore.getById(workstationId);
  if (!workstation) return Response.json({ error: "Workstation not found." }, { status: 404 });

  const planStore = getSharedPlanStore();
  const map = await planStore.getMap(workstation.fingerprint);
  if (!map) return Response.json({ error: "Plan map has not been built yet." }, { status: 404 });

  const node = listAllTrailNodes(map).find((n) => n.id === nodeId);
  if (!node) return Response.json({ error: `Trail level "${nodeId}" not found.` }, { status: 404 });

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const force = Boolean(body.force);
  const providerId = body.providerId;
  const model = typeof body.model === "string" ? body.model.trim() : "";
  const rawBoard = body.board as { width?: unknown; height?: unknown } | undefined;
  const board =
    rawBoard && typeof rawBoard.width === "number" && typeof rawBoard.height === "number" && rawBoard.width > 0 && rawBoard.height > 0
      ? { width: Math.round(rawBoard.width), height: Math.round(rawBoard.height) }
      : undefined;

  if (!force) {
    const cached = await planStore.getNodeContent(workstation.fingerprint, nodeId);
    if (cached && Array.isArray(cached.screens) && cached.screens.length > 0) {
      const cachedStream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(sse("saved", { content: cached, cached: true }));
          controller.enqueue(sse("done", { cached: true }));
          controller.close();
        },
      });
      return new Response(cachedStream, {
        headers: {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        },
      });
    }
  }

  if (!isProviderId(providerId) || !model) {
    return Response.json({ error: "Valid providerId and model are required." }, { status: 400 });
  }

  // Ensure this workstation is active for workspace tool calls (e.g. perceive_page fallback).
  if (!workstation.active) {
    await wsStore.activate(workstation.id).catch(() => undefined);
  }

  // Extract only the slides needed for this single level (instant from PageCache).
  const targetPages = node.pages.slice(0, node.kind === "recap" ? 20 : 12);
  const extractedSlides: Array<{ page: number; title: string; text: string; hasDiagram: boolean }> = [];
  for (const p of targetPages) {
    const [pageData] = await extractDocumentPages(workstation, {
      startPage: p,
      endPage: p,
      signal: request.signal,
    });
    if (pageData) extractedSlides.push(pageData);
  }

  const perSlideBudget = targetPages.length > 8 ? 850 : 1_800;
  const slidesText = extractedSlides
    .map((s) => `[Slide ${s.page}${s.hasDiagram ? " · includes diagram" : ""}] ${s.title}\n${(s.text || "(visual diagram)").slice(0, perSlideBudget)}`)
    .join("\n\n");

  const earlierNodes = listAllTrailNodes(map)
    .filter((n) => n.index < node.index)
    .slice(-4);
  const earlierSummary = earlierNodes
    .map((n) => `#${n.index} ${n.title} (${n.concepts.slice(0, 3).join(", ")})`)
    .join(" → ");

  const originUrl = new URL(request.url);
  const apiBaseUrl = `${originUrl.protocol}//${originUrl.host}`;
  const sessionKey = `plan:${workstation.id}:${node.id}`;
  const sessionStore = getSharedWorkspaceSessionStore();
  // Start with a clean full-viewport board and slides hidden so 100% of the screen belongs to the model.
  sessionStore.syncContext(sessionKey, {
    workstationId: workstation.id,
    canvas: EMPTY_CANVAS,
    viewerVisible: false,
    slidesHiddenByLearner: true,
    page: targetPages[0] ?? 1,
  });
  sessionStore.startReply(sessionKey, { keepPlan: false });

  const abortController = new AbortController();
  const onAbort = () => abortController.abort();
  if (request.signal.aborted) abortController.abort();
  else request.signal.addEventListener("abort", onAbort, { once: true });

  const capturer = new PlanScreenCapturer();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: string, data: object) => {
        if (closed || abortController.signal.aborted) return;
        try {
          controller.enqueue(sse(event, data));
        } catch {
          closed = true;
        }
      };

      const unsubscribe = sessionStore.subscribe(
        sessionKey,
        (command) => {
          if (command.type === "set_canvas" && command.canvas) {
            capturer.noteCanvas(command.canvas);
          }
          send("tool", command);
        },
        "voice",
      );

      try {
        for await (const event of streamProviderReply({
          providerId,
          model,
          systemPrompt: buildPlanBoardSystemPrompt(),
          prompt: buildPlanBoardUserPrompt({ map, node, slidesText, earlierSummary }),
          workspaceTools: true,
          workspaceSessionKey: sessionKey,
          board,
          apiBaseUrl,
          signal: abortController.signal,
        })) {
          if (event.type === "text-delta") {
            capturer.noteText(event.text);
            send("text", { text: event.text });
          } else if (event.type === "done") {
            const screens = capturer.finalize(node.title);
            const content: GeneratedNodeContent = {
              nodeId: node.id,
              kind: node.kind,
              title: node.title,
              mentalModelHook: node.goal,
              memoryAnchors: [],
              screens,
              beats: [],
              activities: [],
              summaryTakeaways: [],
              generatedAt: new Date().toISOString(),
            };
            await planStore.saveNodeContent(workstation.fingerprint, content);
            console.info("[PlanBoardStream] saved measured level", {
              workstationId: workstation.id,
              nodeId: node.id,
              provider: providerId,
              model,
              screens: screens.length,
              durationMs: event.durationMs,
            });
            send("saved", { content, cached: false });
            send("done", { durationMs: event.durationMs, screens: screens.length });
          }
        }
      } catch (err) {
        if (!abortController.signal.aborted) {
          console.error("[PlanBoardStream] failed to author measured level", {
            workstationId,
            nodeId,
            providerId,
            model,
            error: err instanceof Error ? err.message : String(err),
          });
          send("error", { message: err instanceof Error ? err.message : "Failed to build level screens." });
        }
      } finally {
        unsubscribe();
        request.signal.removeEventListener("abort", onAbort);
        if (!closed) {
          closed = true;
          controller.close();
        }
      }
    },
    cancel() {
      abortController.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
