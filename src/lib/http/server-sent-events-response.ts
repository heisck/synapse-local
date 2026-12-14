/** One server-sent event: `event: <name>` and its JSON data, ending in the blank line that closes it. */
export function serverSentEvent(event: string, data: unknown): Uint8Array {
  return new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export const SERVER_SENT_EVENTS_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-cache, no-transform",
  Connection: "keep-alive",
} as const;

type SendServerSentEvent = (event: string, data: object) => void;

/**
 * Streams the events `run` sends, then closes. `signal` aborts when the browser goes away (the request aborts or the
 * stream is cancelled); after that, `send` drops events. `run` reports its own expected failures with an `error`
 * event; anything it throws is logged and sent as one, unless the browser already left.
 */
export function serverSentEventsResponse(
  request: Request,
  run: (send: SendServerSentEvent, signal: AbortSignal) => Promise<void>,
): Response {
  const abortController = new AbortController();
  const onAbort = () => abortController.abort();
  if (request.signal.aborted) abortController.abort();
  else request.signal.addEventListener("abort", onAbort, { once: true });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send: SendServerSentEvent = (event, data) => {
        if (closed || abortController.signal.aborted) return;
        try {
          controller.enqueue(serverSentEvent(event, data));
        } catch {
          closed = true;
        }
      };
      try {
        await run(send, abortController.signal);
      } catch (error) {
        if (!abortController.signal.aborted) {
          console.error("[ServerSentEvents] the stream failed", { url: request.url, error });
          send("error", { message: error instanceof Error ? error.message : "The stream failed." });
        }
      } finally {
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
  return new Response(stream, { headers: SERVER_SENT_EVENTS_HEADERS });
}
