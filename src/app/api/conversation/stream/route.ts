import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { ProviderReplyError } from "@/lib/providers/provider-reply-stream-types";
import { streamProviderReply } from "@/lib/providers/stream-provider-reply";
import { parseConversationRequest } from "@/lib/conversation/parse-conversation-request";
import { getSharedWorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { createTalkerBriefSplitter } from "@/lib/conversation/split-talker-brief";
import { createStreamedCanvasPreviewer } from "@/lib/workspace/preview-streamed-canvas";
import { EMPTY_CANVAS } from "@/lib/workspace/canvas-state";

function serverSentEvent(event: "text" | "tool" | "brief" | "done" | "error", data: object): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/**
 * Streams the reply as server-sent events: `text` / `tool` (silent UI commands), then `done` or `error`. A talker turn
 * (decision 16) sends a `brief` for the builder just before `done`; the brief never appears in `text`.
 */
export async function POST(request: Request) {
  const refused = refuseCrossSiteRequest(request, "ConversationStreamRoute");
  if (refused) return refused;

  const body = await request.json().catch(() => null);
  const input = parseConversationRequest(body);
  if (typeof input === "string") return Response.json({ error: input }, { status: 400 });

  const abortController = new AbortController();
  const onRequestAbort = () => abortController.abort();
  if (request.signal.aborted) abortController.abort();
  else request.signal.addEventListener("abort", onRequestAbort, { once: true });

  const originUrl = new URL(request.url);
  const apiBaseUrl = `${originUrl.protocol}//${originUrl.host}`;
  const sessionKey = input.workspaceSessionKey || "default";
  const { continuesLesson, ...replyInput } = input;
  const reply = streamProviderReply({ ...replyInput, apiBaseUrl, signal: abortController.signal });
  const briefSplitter = input.role === "talker" ? createTalkerBriefSplitter() : null;
  const previewCanvas = input.workspaceTools
    ? createStreamedCanvasPreviewer(() => getSharedWorkspaceSessionStore().getState(sessionKey).canvas ?? EMPTY_CANVAS, { providerId: input.providerId })
    : null;
  let cancelled = false;
  // A talker aside runs beside the builder's reply on the same session, so it must not reset that reply's part count
  // or reopen a reply keep_teaching ended (review).
  // The builder works for the voice's reply (phase 8 decision 11): it must not reset that reply's count or plan either.
  // A chained lesson reply keeps the last reply's plan: its builder may still be building a part (p11h eval).
  if (input.workspaceTools && input.role !== "talker" && input.role !== "builder") {
    getSharedWorkspaceSessionStore().startReply(sessionKey, { keepPlan: continuesLesson === true });
  }
  // Spoken text is counted in the session, so a cue to a box can tell whether any words came before it (decision 43).
  // The builder's text is never spoken.
  const enqueueText = (controller: ReadableStreamDefaultController<Uint8Array>, text: string) => {
    if (input.workspaceTools && input.role !== "builder") getSharedWorkspaceSessionStore().noteSpokenText(sessionKey, text.length);
    controller.enqueue(serverSentEvent("text", { text }));
  };
  let unsubscribeTools: (() => void) | null = null;

  const cleanup = () => {
    request.signal.removeEventListener("abort", onRequestAbort);
    unsubscribeTools?.();
    unsubscribeTools = null;
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      if (input.workspaceTools) {
        unsubscribeTools = getSharedWorkspaceSessionStore().subscribe(sessionKey, (command) => {
          if (!cancelled) controller.enqueue(serverSentEvent("tool", command));
        }, input.role === "builder" ? "builder" : "voice");
      }
    },
    async pull(controller) {
      try {
        // A pull that enqueues nothing may not be pulled again, so read on past text held back by the brief splitter
        // and past tool input that brings no new preview.
        let next = await reply.next();
        while (!cancelled && !next.done) {
          const event = next.value;
          if (event.type === "text-delta" && briefSplitter) {
            const held = briefSplitter.push(event.text);
            if (held) return enqueueText(controller, held);
          } else if (event.type === "tool-input" || event.type === "tool-finished") {
            const preview = previewCanvas?.(event);
            if (preview) return controller.enqueue(serverSentEvent("tool", preview));
          } else break;
          next = await reply.next();
        }
        if (cancelled) return;
        if (next.done) {
          cleanup();
          return controller.close();
        }
        const event = next.value;
        if (event.type === "text-delta") return enqueueText(controller, event.text);
        if (event.type !== "done") return;
        if (briefSplitter) {
          const { spoken, brief } = briefSplitter.finish();
          if (spoken) enqueueText(controller, spoken);
          controller.enqueue(serverSentEvent("brief", { brief }));
          console.info("[ConversationStreamRoute] talker brief", { providerId: input.providerId, chars: brief?.length ?? 0 });
        }
        controller.enqueue(serverSentEvent("done", { sessionId: event.sessionId, durationMs: event.durationMs }));
      } catch (error) {
        cleanup();
        if (cancelled || abortController.signal.aborted) {
          if (!cancelled) controller.close();
          return;
        }
        const message = error instanceof ProviderReplyError ? error.message : "Something went wrong while getting the reply.";
        if (!(error instanceof ProviderReplyError)) console.error("[ConversationStreamRoute] unexpected failure", error);
        controller.enqueue(serverSentEvent("error", { message }));
        controller.close();
      }
    },
    // The browser went away: abort the CLI signal immediately so blocked generators exit.
    async cancel() {
      cancelled = true;
      abortController.abort();
      cleanup();
      console.info("[ConversationStreamRoute] client disconnected, stopping reply", { providerId: input.providerId });
      await reply.return(undefined);
    },
  });

  return new Response(stream, {
    headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-cache, no-transform" },
  });
}
