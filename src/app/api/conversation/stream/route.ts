import { refuseCrossSiteRequest } from "@/lib/http/find-cross-site-request-problem";
import { ProviderReplyError } from "@/lib/providers/provider-reply-stream-types";
import { streamProviderReply } from "@/lib/providers/stream-provider-reply";
import { parseConversationRequest } from "@/lib/conversation/parse-conversation-request";
import { getSharedWorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { createTalkerBriefSplitter } from "@/lib/conversation/split-talker-brief";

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
  const reply = streamProviderReply({ ...input, apiBaseUrl, signal: abortController.signal });
  const briefSplitter = input.role === "talker" ? createTalkerBriefSplitter() : null;
  let cancelled = false;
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
        });
      }
    },
    async pull(controller) {
      try {
        // A pull that enqueues nothing may not be pulled again, so read on past text held back by the brief splitter.
        let next = await reply.next();
        let held = "";
        while (!cancelled && !next.done && next.value.type === "text-delta" && briefSplitter) {
          held = briefSplitter.push(next.value.text);
          if (held) break;
          next = await reply.next();
        }
        if (cancelled) return;
        if (held) return controller.enqueue(serverSentEvent("text", { text: held }));
        if (next.done) {
          cleanup();
          return controller.close();
        }
        const event = next.value;
        if (event.type === "text-delta") return controller.enqueue(serverSentEvent("text", { text: event.text }));
        if (briefSplitter) {
          const { spoken, brief } = briefSplitter.finish();
          if (spoken) controller.enqueue(serverSentEvent("text", { text: spoken }));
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
