import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readServerSentEvents,
  runConversationTurn,
} from "@/lib/conversation/stream-conversation-turn";
import { PcmQueue } from "@/lib/speech/pocket-tts-client";

function byteStream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

class FakeSource {
  buffer: { duration: number } | null = null;
  onended: (() => void) | null = null;
  stopped = false;
  constructor(private readonly ctx: FakeContext) {}
  connect() { /* no-op */ }
  start(at: number) {
    this.ctx.started.push(this);
    const end = at + (this.buffer?.duration ?? 0);
    setTimeout(() => {
      if (!this.stopped) this.ctx.currentTime = Math.max(this.ctx.currentTime, end);
    }, 5);
  }
  stop() {
    this.stopped = true;
  }
}

class FakeContext {
  static last: FakeContext | null = null;
  currentTime = 10;
  state: "running" | "suspended" | "closed" = "running";
  started: FakeSource[] = [];
  constructor() {
    FakeContext.last = this;
  }
  createBuffer(_channels: number, length: number, sampleRate: number) {
    return { duration: length / sampleRate, getChannelData: () => new Float32Array(length) };
  }
  createBufferSource() {
    return new FakeSource(this);
  }
  resume() {
    return Promise.resolve();
  }
  close() {
    this.state = "closed";
    return Promise.resolve();
  }
  get destination() {
    return {};
  }
}

beforeEach(() => {
  vi.stubGlobal("window", { AudioContext: FakeContext });
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("readServerSentEvents", () => {
  it("parses SSE events split across arbitrary network chunks", async () => {
    const events: Array<{ event: string; data: string }> = [];
    for await (const ev of readServerSentEvents(
      byteStream(['event: text\nda', 'ta: {"text":"Hi"}\n\nevent: do', 'ne\ndata: {"sessionId":"s1"}\n\n']),
    )) {
      events.push(ev);
    }
    expect(events).toEqual([
      { event: "text", data: '{"text":"Hi"}' },
      { event: "done", data: '{"sessionId":"s1"}' },
    ]);
  });
});

describe("runConversationTurn", () => {
  it("streams text, speaks sentences via Pocket TTS, and records first-text and first-audio timings", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url === "/api/conversation/stream") {
        return new Response(
          byteStream([
            'event: text\ndata: {"text":"Osmosis moves water. "}\n\n',
            'event: text\ndata: {"text":"```py\\nx=1\\n```"}\n\n',
            'event: done\ndata: {"sessionId":"sess-1","durationMs":12}\n\n',
          ]),
          { headers: { "Content-Type": "text/event-stream" } },
        );
      }
      return new Response(new Uint8Array(4800), { headers: { "X-Sample-Rate": "24000" } });
    });

    const texts: string[] = [];
    const shownList: string[] = [];
    const queue = new PcmQueue();
    const result = await runConversationTurn({
      providerId: "claude-code",
      model: "haiku",
      prompt: "Explain osmosis",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      queue,
      onText: (t) => texts.push(t),
      onShown: (s) => shownList.push(s),
    });

    expect(result.text).toBe("Osmosis moves water. ```py\nx=1\n```");
    expect(result.shown).toBe("```py\nx=1\n```");
    expect(result.sessionId).toBe("sess-1");
    expect(result.timings.timeToFirstTextMs).toEqual(expect.any(Number));
    expect(result.timings.timeToFirstAudioMs).toEqual(expect.any(Number));
    expect(result.stopped).toBe(false);
    expect(texts.length).toBe(2);
    expect(shownList.at(-1)).toBe("```py\nx=1\n```");
    expect(console.info).toHaveBeenCalledWith("[VoiceTurn] first text", expect.objectContaining({ providerId: "claude-code" }));
    expect(console.info).toHaveBeenCalledWith("[VoiceTurn] first audio", expect.objectContaining({ providerId: "claude-code" }));
  });

  it("keeps streaming text and surfaces a speech warning when the voice helper is offline", async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url === "/api/conversation/stream") {
        return new Response(
          byteStream(['event: text\ndata: {"text":"Hello."}\n\nevent: done\ndata: {"sessionId":null}\n\n']),
          { headers: { "Content-Type": "text/event-stream" } },
        );
      }
      throw new TypeError("ECONNREFUSED");
    });

    const warnings: string[] = [];
    const result = await runConversationTurn({
      providerId: "codex",
      model: "gpt-6-luna",
      prompt: "Hi",
      fetchImpl: fetchImpl as unknown as typeof fetch,
      queue: new PcmQueue(),
      onSpeechWarning: (msg) => warnings.push(msg),
    });

    expect(result.text).toBe("Hello.");
    expect(result.timings.timeToFirstAudioMs).toBeNull();
    expect(warnings[0]).toContain("not running");
  });

  it("surfaces a provider error event from the stream", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(byteStream(['event: error\ndata: {"message":"Unknown model"}\n\n']), {
        headers: { "Content-Type": "text/event-stream" },
      }),
    );

    await expect(
      runConversationTurn({
        providerId: "claude-code",
        model: "bad",
        prompt: "Hi",
        speak: false,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).rejects.toThrow("Unknown model");
  });

  it("stops both the stream and TTS playback immediately when aborted mid-reply", async () => {
    const controller = new AbortController();
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/conversation/stream") {
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(encoder.encode('event: text\ndata: {"text":"First sentence. "}\n\n'));
            init?.signal?.addEventListener("abort", () => c.close(), { once: true });
          },
        });
        return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
      }
      return new Response(new Uint8Array(4800), { headers: { "X-Sample-Rate": "24000" } });
    });

    const queue = new PcmQueue();
    const pending = runConversationTurn({
      providerId: "claude-code",
      model: "haiku",
      prompt: "Talk",
      signal: controller.signal,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      queue,
      onTimings: (t) => {
        if (t.timeToFirstAudioMs !== null) controller.abort();
      },
    });

    const result = await pending;
    expect(result.stopped).toBe(true);
    expect(FakeContext.last!.started.every((s) => s.stopped)).toBe(true);
  });

  it("awaits in-flight speech cleanup and resolves stopped=true when AbortError rejects stream read", async () => {
    const controller = new AbortController();
    let resolveSpeechFetch!: (res: Response) => void;
    let speechSettled = false;

    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === "/api/conversation/stream") {
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(c) {
            c.enqueue(encoder.encode('event: text\ndata: {"text":"First sentence. "}\n\n'));
            init?.signal?.addEventListener(
              "abort",
              () => c.error(new DOMException("The operation was aborted.", "AbortError")),
              { once: true },
            );
          },
        });
        return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
      }
      return new Promise<Response>((resolve) => {
        resolveSpeechFetch = resolve;
      });
    });

    const pending = runConversationTurn({
      providerId: "claude-code",
      model: "haiku",
      prompt: "Talk",
      signal: controller.signal,
      fetchImpl: fetchImpl as unknown as typeof fetch,
      queue: new PcmQueue(),
      onText: () => {
        // Give speak loop one tick to issue TTS fetch, then abort before TTS fetch resolves.
        setTimeout(() => controller.abort(), 5);
      },
    });

    await new Promise((r) => setTimeout(r, 25));
    expect(resolveSpeechFetch).toBeTypeOf("function");

    const raced = await Promise.race([
      pending.then(() => {
        speechSettled = true;
        return "settled";
      }),
      new Promise<"pending">((r) => setTimeout(() => r("pending"), 20)),
    ]);
    expect(raced).toBe("pending");
    expect(speechSettled).toBe(false);

    resolveSpeechFetch(new Response(new Uint8Array(4800), { headers: { "X-Sample-Rate": "24000" } }));
    const result = await pending;
    expect(result.stopped).toBe(true);
  });
});
