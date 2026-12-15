import { SERVER_SENT_EVENTS_HEADERS, serverSentEvent } from "@/lib/http/server-sent-events-response";
import { ProviderReplyError } from "@/lib/providers/provider-reply-stream-types";
import { streamProviderReply } from "@/lib/providers/stream-provider-reply";
import { parseConversationRequest } from "@/lib/conversation/parse-conversation-request";
import { getSharedWorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { createStreamedCanvasPreviewer } from "@/lib/workspace/preview-streamed-canvas";
import { EMPTY_CANVAS } from "@/lib/workspace/canvas-state";

export async function POST(request: Request) {

  const body = await request.json().catch(() => null);
  const input = parseConversationRequest(body);
  if (typeof input === "string") return Response.json({ error: input }, { status: 400 });

  const abortController = new AbortController();

  const originUrl = new URL(request.url);
  const apiBaseUrl = `${originUrl.protocol}//${originUrl.host}`;
  const sessionKey = input.workspaceSessionKey || "default";
  const reply = streamProviderReply({ ...input, apiBaseUrl, signal: abortController.signal });
  const previewCanvas = input.workspaceTools
    ? createStreamedCanvasPreviewer(() => getSharedWorkspaceSessionStore().getState(sessionKey).canvas ?? EMPTY_CANVAS, { providerId: input.providerId })
    : null;
  let cancelled = false;
  if (input.workspaceTools) {
    getSharedWorkspaceSessionStore().startReply(sessionKey);
  }
  // Spoken text is counted in the session, so a cue to a box can tell whether any words came before it (decision 43).
  const enqueueText = (controller: ReadableStreamDefaultController<Uint8Array>, text: string) => {
    if (input.workspaceTools) getSharedWorkspaceSessionStore().noteSpokenText(sessionKey, text.length);
    controller.enqueue(serverSentEvent("text", { text }));
  };
  let unsubscribeTools: (() => void) | null = null;
  let onRequestAbort: () => void;

  const cleanup = () => {
    request.signal.removeEventListener("abort", onRequestAbort);
    unsubscribeTools?.();
    unsubscribeTools = null;
  };

  // The request can abort while a full response queue has suspended the generator at a yield.
  const stopReply = async () => {
    if (cancelled) return;
    cancelled = true;
    cleanup();
    abortController.abort();
    console.info("[ConversationStreamRoute] client disconnected, stopping reply", { providerId: input.providerId });
    await reply.return(undefined);
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      onRequestAbort = () => {
        controller.close();
        void stopReply().catch((error: unknown) => console.error("[ConversationStreamRoute] could not stop reply", error));
      };
      if (request.signal.aborted) return onRequestAbort();
      request.signal.addEventListener("abort", onRequestAbort, { once: true });
      if (input.workspaceTools) {
        unsubscribeTools = getSharedWorkspaceSessionStore().subscribe(sessionKey, (command) => {
          if (!cancelled) controller.enqueue(serverSentEvent("tool", command));
        });
      }
    },
    async pull(controller) {
      try {
        let next = await reply.next();
        while (!cancelled && !next.done) {
          const event = next.value;
          if (event.type === "tool-input" || event.type === "tool-finished") {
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
    cancel: stopReply,
  });

  return new Response(stream, { headers: SERVER_SENT_EVENTS_HEADERS });
}
