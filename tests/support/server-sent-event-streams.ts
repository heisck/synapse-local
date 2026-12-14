const encoder = new TextEncoder();

/** One server-sent event, encoded as the conversation route writes it. */
const sseEvent = (event: string, data: unknown) => encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

/** A finished stream of events. An event named "hang" leaves it open, as a provider still writing, until `signal` aborts. */
export function sseStream(events: Array<{ event: string; data: unknown }>, signal?: AbortSignal | null): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const item of events) {
        if (item.event === "hang") {
          signal?.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")), { once: true });
          return;
        }
        controller.enqueue(sseEvent(item.event, item.data));
      }
      controller.close();
    },
  });
}

/** A provider reply the test writes event by event, as a model still building. Aborting `signal` errors it. */
export function liveReply(signal?: AbortSignal | null) {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const state = { aborted: false };
  const stream = new ReadableStream<Uint8Array>({ start(c) { controller = c; } });
  signal?.addEventListener("abort", () => {
    state.aborted = true;
    try { controller.error(new DOMException("Aborted", "AbortError")); } catch { /* already closed */ }
  }, { once: true });
  return {
    stream,
    state,
    send: (event: string, data: unknown) => controller.enqueue(sseEvent(event, data)),
    end: () => controller.close(),
  };
}
