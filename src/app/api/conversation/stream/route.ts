import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { ProviderReplyError } from "@/lib/providers/provider-reply-stream-types";
import { streamProviderReply } from "@/lib/providers/stream-provider-reply";
import { parseConversationRequest } from "@/lib/conversation/parse-conversation-request";

function serverSentEvent(event: "text" | "done" | "error", data: object): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/** Streams the reply as server-sent events: `text` (each delta), then `done` or `error`. */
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

  const reply = streamProviderReply({ ...input, signal: abortController.signal });
  let cancelled = false;

  const cleanup = () => {
    request.signal.removeEventListener("abort", onRequestAbort);
  };

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const next = await reply.next();
        if (cancelled) return;
        if (next.done) {
          cleanup();
          return controller.close();
        }
        const event = next.value;
        controller.enqueue(event.type === "text-delta"
          ? serverSentEvent("text", { text: event.text })
          : serverSentEvent("done", { sessionId: event.sessionId, durationMs: event.durationMs }));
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
