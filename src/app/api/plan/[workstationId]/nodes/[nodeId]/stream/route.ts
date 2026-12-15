import { randomUUID } from "node:crypto";
import { serverSentEventsResponse } from "@/lib/http/server-sent-events-response";
import { extractDocumentPages } from "@/lib/plan/extract-document-pages";
import { PlanScreenCapturer } from "@/lib/plan/plan-board-capture";
import { getSharedPlanStore } from "@/lib/plan/plan-store";
import { buildPlanBoardSystemPrompt, buildPlanBoardUserPrompt } from "@/lib/plan/plan-teaching-prompt";
import { openPlanNode } from "@/lib/plan/open-plan-node";
import { listAllTrailNodes, type GeneratedNodeContent } from "@/lib/plan/plan-types";
import { isProviderId } from "@/lib/providers/detect-installed-provider-clis";
import { streamProviderReply } from "@/lib/providers/stream-provider-reply";
import { getSharedWorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { getSharedWorkstationStore } from "@/lib/workstations/workstation-store";
import { EMPTY_CANVAS } from "@/lib/workspace/canvas-state";

/**
 * Streams a live, browser-measured Plan Mode level build using the EXACT same workspace tools
 * (`put_elements`, `arrange_elements`, `find_images`, `find_videos`, `control_element`, `inspect_scene`)
 * as Voice Mode. Captures every measured board + reading explanation and saves them to PlanStore on disk.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ workstationId: string; nodeId: string }> },
) {
  const opened = await openPlanNode(context);
  if (opened instanceof Response) return opened;
  const { workstation, map, node } = opened;
  const planStore = getSharedPlanStore();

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
    const cached = await planStore.getNodeContent(workstation.fingerprint, node.id);
    if (cached && cached.kind === node.kind && Array.isArray(cached.screens) && cached.screens.length > 0) {
      return serverSentEventsResponse(request, async (send) => {
        send("saved", { content: cached, cached: true });
        send("done", { cached: true });
      });
    }
  }

  if (!isProviderId(providerId) || !model) {
    return Response.json({ error: "Valid providerId and model are required." }, { status: 400 });
  }

  // Ensure this workstation is active for workspace tool calls (e.g. perceive_page fallback).
  if (!workstation.active) {
    await getSharedWorkstationStore().activate(workstation.id).catch((err: unknown) => {
      console.warn("[PlanBoardStream] could not activate the workstation; page tools may miss it", {
        workstationId: workstation.id,
        error: err instanceof Error ? err.message : String(err),
      });
    });
  }

  // Extract only the slides needed for this single level (instant from PageCache).
  const targetPages = node.pages.slice(0, node.kind === "recap" ? 20 : 12);
  const extractedSlides: Array<{ page: number; title: string; text: string; hasDiagram: boolean }> = [];
  for (const p of targetPages) {
    try {
      const [pageData] = await extractDocumentPages(workstation, { startPage: p, endPage: p, signal: request.signal });
      if (pageData) extractedSlides.push(pageData);
    } catch (err) {
      if (request.signal.aborted) return new Response(null, { status: 499 });
      console.warn("[PlanBoardStream] could not read a slide; building the level without it", {
        workstationId: workstation.id,
        nodeId: node.id,
        page: p,
        error: err instanceof Error ? err.message : String(err),
      });
    }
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
  // A fresh key per build, so two builds of one level never share a board; deleted when the stream ends.
  const sessionKey = `plan:${workstation.id}:${node.id}:${randomUUID().slice(0, 12)}`;
  const sessionStore = getSharedWorkspaceSessionStore();
  // Start with a clean full-viewport board and slides hidden so 100% of the screen belongs to the model.
  sessionStore.syncContext(sessionKey, {
    workstationId: workstation.id,
    canvas: EMPTY_CANVAS,
    viewerVisible: false,
    slidesHiddenByLearner: true,
    page: targetPages[0] ?? 1,
  });
  sessionStore.startReply(sessionKey);

  const capturer = new PlanScreenCapturer();

  return serverSentEventsResponse(request, async (send, signal) => {
    const unsubscribe = sessionStore.subscribe(
      sessionKey,
      (command) => {
        if (command.type === "set_canvas" && command.canvas) {
          capturer.noteCanvas(command.canvas);
        }
        send("tool", command);
      },
    );

    let finished = false;
    try {
      for await (const event of streamProviderReply({
        providerId,
        model,
        systemPrompt: buildPlanBoardSystemPrompt(),
        prompt: buildPlanBoardUserPrompt({ map, node, slidesText, earlierSummary }),
        workspaceTools: true,
        reader: true,
        workspaceSessionKey: sessionKey,
        board,
        apiBaseUrl,
        signal,
      })) {
        if (event.type === "text-delta") {
          // The written explanation is this lesson's speech: counted so a scene cue right after it is not refused.
          sessionStore.noteSpokenText(sessionKey, event.text.length);
          capturer.noteText(event.text);
          send("text", { text: event.text });
        } else if (event.type === "done") {
          finished = true;
          const screens = capturer.finalize(node.title);
          if (screens.length === 0) {
            // Saving an empty level would cache it forever; let the learner retry instead.
            console.error("[PlanBoardStream] the model finished without building any screen", {
              workstationId: workstation.id,
              nodeId: node.id,
              provider: providerId,
              model,
              durationMs: event.durationMs,
            });
            send("error", { message: "The model finished without building this level. Try again." });
            break;
          }
          const content: GeneratedNodeContent = {
            nodeId: node.id,
            kind: node.kind,
            title: node.title,
            screens,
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
      if (!finished && !signal.aborted) {
        console.error("[PlanBoardStream] the provider stream ended without finishing the level", {
          workstationId: workstation.id,
          nodeId: node.id,
          provider: providerId,
          model,
        });
        send("error", { message: "The model stopped before finishing this level. Try again." });
      }
    } catch (err) {
      if (!signal.aborted) {
        console.error("[PlanBoardStream] failed to author measured level", {
          workstationId: workstation.id,
          nodeId: node.id,
          providerId,
          model,
          error: err instanceof Error ? err.message : String(err),
        });
        send("error", { message: err instanceof Error ? err.message : "Failed to build level screens." });
      }
    } finally {
      unsubscribe();
      sessionStore.deleteSession(sessionKey);
    }
  });
}
