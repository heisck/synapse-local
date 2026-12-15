import { describe, expect, it, vi } from "vitest";
import { readServerSentEvents } from "@/lib/conversation/read-server-sent-events";

function byteStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

async function collect(chunks: string[]) {
  const events: Array<{ event: string; data: string }> = [];
  for await (const ev of readServerSentEvents(byteStream(chunks))) events.push(ev);
  return events;
}

describe("readServerSentEvents", () => {
  it("parses SSE events split across arbitrary network chunks", async () => {
    expect(
      await collect(['event: text\nda', 'ta: {"text":"Hi"}\n\nevent: do', 'ne\ndata: {"sessionId":"s1"}\n\n']),
    ).toEqual([
      { event: "text", data: '{"text":"Hi"}' },
      { event: "done", data: '{"sessionId":"s1"}' },
    ]);
  });

  it("joins multi-line data, skips comments, and keeps a final event that has no blank line after it", async () => {
    expect(await collect([": keep-alive\r\n\r\ndata: a\r\ndata: b\r\n\r\nevent: done\ndata: {}"])).toEqual([
      { event: "message", data: "a\nb" },
      { event: "done", data: "{}" },
    ]);
  });

  it("yields nothing for an empty stream", async () => {
    expect(await collect([])).toEqual([]);
  });

  it("cancels the underlying response when the consumer stops after an event", async () => {
    let cancelled = false;
    const body = new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode("event: error\ndata: failed\n\n")); },
      cancel() { cancelled = true; },
    });
    for await (const event of readServerSentEvents(body)) {
      expect(event.event).toBe("error");
      break;
    }
    expect(cancelled).toBe(true);
    expect(body.locked).toBe(false);
  });

  it("propagates an aborted read without reporting a second failure to cancel it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const error = new DOMException("Aborted", "AbortError");
    const body = new ReadableStream<Uint8Array>({ pull(controller) { controller.error(error); } });
    try {
      await expect(readServerSentEvents(body).next()).rejects.toBe(error);
      expect(warn).not.toHaveBeenCalled();
      expect(body.locked).toBe(false);
    } finally {
      warn.mockRestore();
    }
  });

  it("assembles a large board with split UTF-8 and CRLF boundaries without leaking fields into the next event", async () => {
    const board = "重".repeat(350_000);
    const bytes = new TextEncoder().encode(`event: tool\r\ndata: ${board}\r\n\r\ndata: tail`);
    const body = new ReadableStream({
      start(controller) {
        for (let start = 0; start < bytes.length; start += 1024) controller.enqueue(bytes.subarray(start, start + 1024));
        controller.close();
      },
    });
    const events = [];
    for await (const event of readServerSentEvents(body)) events.push(event);
    expect(events).toEqual([{ event: "tool", data: board }, { event: "message", data: "tail" }]);
    expect(await collect(["data: one\r", "\n\r", "\ndata: two"])).toEqual([
      { event: "message", data: "one" }, { event: "message", data: "two" },
    ]);
  });
});
