import { describe, expect, it } from "vitest";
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
});
