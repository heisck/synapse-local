import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_HELPER_VOICE,
  DEFAULT_KOKORO_VOICE,
  FRAMED_SPEECH_TYPE,
  HELPER_MAX_SPEECH_CHARS,
  HELPER_VOICES,
  KOKORO_VOICES,
  PcmQueue,
  SPEECH_ENGINES,
  VOICE_HELPER_BASE,
  DEFAULT_VOICE_HELPER_PORT,
  VOICE_HELPER_PORT,
  voiceHelperPortFrom,
  VoiceHelperError,
  collectSpeech,
  helperSpeechStream,
  helperStartCommand,
  pcm16ToFloat32,
  prepareForPocket,
  probeVoiceHelper,
  readPcm16,
  readSpeechFrames,
  sampleRateOf,
  speakChunksWithPocketTts,
  speakSpeechFeedWithPocketTts,
} from "@/lib/speech/pocket-tts-client";
import { SpeechFeed } from "@/lib/speech/split-reply-into-speech-chunks";

function streamOf(chunks: Uint8Array[]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
}

async function all(iterable: AsyncIterable<Float32Array>): Promise<number[]> {
  const out: number[] = [];
  for await (const chunk of iterable) out.push(...chunk);
  return out;
}

class FakeSource {
  buffer: { duration: number } | null = null;
  onended: (() => void) | null = null;
  startedAt = -1;
  stopped = false;
  constructor(private readonly context: FakeContext) {}
  connect() { /* no-op */ }
  start(at: number) {
    this.startedAt = at;
    this.context.started.push(this);
  }
  stop() {
    this.stopped = true;
  }
}

class FakeContext {
  static last: FakeContext | null = null;
  currentTime = 0;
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
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("probing and error handling when helper is not running", () => {
  it("reports ready with version and stt when /health answers as synapse-voice-helper", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ name: "synapse-voice-helper", version: 1, stt: { model: "parakeet" } })),
    );
    await expect(probeVoiceHelper(fetchImpl as unknown as typeof fetch)).resolves.toEqual({
      status: "ready",
      version: 1,
      stt: true,
    });
    expect((fetchImpl.mock.calls[0] as unknown as [string])[0]).toBe(`${VOICE_HELPER_BASE}/health`);
  });

  it("reports unreachable on network failure, refusal, or another server on the port", async () => {
    const down = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const refused = vi.fn(async () => new Response("{}", { status: 403 }));
    const wrong = vi.fn(async () => new Response(JSON.stringify({ status: "ok" })));

    await expect(probeVoiceHelper(down as unknown as typeof fetch)).resolves.toEqual({ status: "unreachable" });
    await expect(probeVoiceHelper(refused as unknown as typeof fetch)).resolves.toEqual({ status: "unreachable" });
    await expect(probeVoiceHelper(wrong as unknown as typeof fetch)).resolves.toEqual({ status: "unreachable" });
  });

  it("rejects with a clear start-command message when the helper is not running", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });

    const err = await speakChunksWithPocketTts(["Hello."], {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      origin: "http://localhost:3000",
    }).catch((error: unknown) => error);

    expect(err).toBeInstanceOf(VoiceHelperError);
    expect((err as VoiceHelperError).code).toBe("HELPER_UNREACHABLE");
    expect((err as Error).message).toContain("not running");
    expect((err as Error).message).toContain("uv run voice-helper/voice-helper.py --origin http://localhost:3000");
  });

  it("rejects with HELPER_REFUSED when the helper denies the origin", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ error: "This helper was not started for this site." }), { status: 403 }),
    );
    await expect(
      helperSpeechStream("Hi", { fetchImpl: fetchImpl as unknown as typeof fetch }),
    ).rejects.toMatchObject({ code: "HELPER_REFUSED" });
  });

  it("falls back to a safe origin in helperStartCommand if given an unsafe string", () => {
    expect(helperStartCommand("http://evil$(id)")).toBe(
      "uv run voice-helper/voice-helper.py --origin http://localhost:3000",
    );
  });
});

describe("prepareForPocket", () => {
  it.each([
    ["Go back to slide 21.", "Go back to slide twenty one."],
    ["On 2026-09-26, 50% passed.", "On twenty six September twenty twenty six, fifty percent passed."],
    ["Sleep 3-5 hours.", "Sleep three to five hours."],
    ["Use CSS and an API, or APIs.", "Use C S S and an A P I, or A P I's."],
    ["Machine learning (ML) runs on GPUs and GIFs.", "Machine learning, M L, runs on G P U's and GIFs."],
    ["It ends in a cache (a small memory).", "It ends in a cache, a small memory."],
    ["Name the file(s) here.", "Name the file(s) here."],
    ["It costs $300, vs. $1,200 for the big one.", "It costs $300, versus $1,200 for the big one."],
    ["Fig. 2 lists apples, pears, etc. Then it stops.", "figure two lists apples, pears, et cetera. Then it stops."],
    ["Sorting takes O(n log n) steps.", "Sorting takes big O of n log n steps."],
    ["If f(x) = 2x + 1, then x/3 = 1.", "If f of x equals 2x + one, then x over three equals one."],
    ["It ran at 60 km/h for 0.2 s and 10px.", "It ran at sixty kilometres per hour for 0.2 seconds and ten pixels."],
    ["Disk I/O in the 1990s, and/or 12/10/2026.", "Disk I/O in the 1990s, and/or 12/10/2026."],
    // Review: dates and ratios were read as fractions, "twelve over twenty five".
    ["Meet at 12/25 or 24/7, and halve it: 1/2 or x/10.", "Meet at 12/25 or 24/7, and halve it: one over two or x over ten."],
    ["Bread & butter at 5 MB.", "Bread and butter at five megabytes."],
    // Phase 7 eval: a symbol said as a word left "total, equals , two".
    ["The tokens are total, =, 2, +, and 3.", "The tokens are total, equals, two, +, and three."],
    ["Save main.py and check x >= 3.", "Save main dot py and check x is greater than or equal to three."],
    ["We go live at noon, where do you live?", "We go lyve at noon, where do you live?"],
    ["That\u2019s \u201Cright\u201D, e.g., ok.", "That's \"right\", for example ok."],
  ])("normalizes %j -> %j", (input, expected) => {
    expect(prepareForPocket(input)).toBe(expected);
  });
});

describe("PCM and framed speech decoding", () => {
  it("cancels the speech body when the caller stops reading early, so the helper stops making dropped audio", async () => {
    for (const read of [readPcm16, (body: ReadableStream<Uint8Array>) => readSpeechFrames(body)]) {
      const cancel = vi.fn();
      const frame = new Uint8Array([0x41, 0, 0, 0, 2, 0x00, 0x40]);
      const body = new ReadableStream<Uint8Array>({ pull(c) { c.enqueue(read === readPcm16 ? new Uint8Array([0x00, 0x40]) : frame); }, cancel });
      for await (const chunk of read(body)) {
        expect(chunk.length).toBe(1);
        break;
      }
      expect(cancel).toHaveBeenCalledTimes(1);
    }
  });

  it("does not cancel a speech body that ended or failed", async () => {
    const cancel = vi.fn();
    const ended = new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array([0x00, 0x40])); c.close(); }, cancel });
    await all(readPcm16(ended));
    expect(cancel).not.toHaveBeenCalled();
    // A stopped request: nothing to cancel, and no warning about it.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const read of [readPcm16, (body: ReadableStream<Uint8Array>) => readSpeechFrames(body)]) {
      const failed = new ReadableStream<Uint8Array>({ start(c) { c.error(new DOMException("Aborted", "AbortError")); } });
      await expect(all(read(failed))).rejects.toThrow("Aborted");
    }
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("decodes signed 16-bit PCM split across odd chunk boundaries", async () => {
    const samples = await all(readPcm16(streamOf([new Uint8Array([0x00]), new Uint8Array([0x40, 0x00, 0xc0, 0x7f])])));
    expect(samples).toEqual([0.5, -0.5]);
    expect(pcm16ToFloat32(new Uint8Array([0x00, 0x80]))[0]).toBe(-1);
  });

  it("reads declared sample rates and rejects invalid ones", () => {
    expect(sampleRateOf(new Response("", { headers: { "X-Sample-Rate": "16000" } }), 24_000)).toBe(16_000);
    expect(sampleRateOf(new Response("", { headers: { "X-Sample-Rate": "0" } }), 24_000)).toBe(24_000);
  });

  it("decodes M marks and A audio frames across split chunks", async () => {
    const mark = (unit: number) => {
      const out = new Uint8Array(9);
      out[0] = 0x4d;
      new DataView(out.buffer).setUint32(1, 4);
      new DataView(out.buffer).setUint32(5, unit);
      return out;
    };
    const audio = (sample: number) => {
      const out = new Uint8Array(7);
      out[0] = 0x41;
      new DataView(out.buffer).setUint32(1, 2);
      new DataView(out.buffer).setInt16(5, sample, true);
      return out;
    };
    const combined = new Uint8Array([...mark(0), ...audio(16384), ...mark(1), ...audio(-16384)]);
    const units: number[] = [];
    const chunks = await all(
      readSpeechFrames(streamOf([combined.subarray(0, 7), combined.subarray(7)]), (u) => units.push(u)),
    );
    expect(units).toEqual([0, 1]);
    expect(chunks).toEqual([0.5, -0.5]);
    expect(FRAMED_SPEECH_TYPE).toBe("application/x-synapse-speech");
  });
});

describe("speaking chunks in order and stopping mid-reply", () => {
  function pcmBytes(sampleCount: number): Uint8Array {
    return new Uint8Array(sampleCount * 2);
  }

  it("speaks chunks in order on one gapless PcmQueue timeline and drains", async () => {
    const requestedInputs: string[] = [];
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as { input: string; voice: string };
      requestedInputs.push(body.input);
      expect(body.voice).toBe(DEFAULT_HELPER_VOICE);
      // 24,000 samples = 1.0s of 24kHz audio per chunk.
      return new Response(streamOf([pcmBytes(12_000), pcmBytes(12_000)]), {
        headers: { "X-Sample-Rate": "24000" },
      });
    });

    const queue = new PcmQueue();
    let firstAudioCalls = 0;
    const playing = speakChunksWithPocketTts(["First chunk.", "Slide 2."], {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      queue,
      onFirstAudio: () => {
        firstAudioCalls += 1;
      },
    });

    // Advance the audio clock once chunks are queued so queue.drained() finishes.
    await new Promise((resolve) => setTimeout(resolve, 20));
    FakeContext.last!.currentTime = 3;
    const result = await playing;

    expect(result).toEqual({ chunksSpoken: 2, stopped: false });
    expect(requestedInputs).toEqual(["First chunk.", "Slide two."]);
    expect(firstAudioCalls).toBe(1);
    const starts = FakeContext.last!.started.map((source) => source.startedAt);
    expect(starts).toHaveLength(4);
    expect(starts[0]).toBeCloseTo(0.02);
    expect(starts[1]).toBeCloseTo(0.52);
    expect(starts[2]).toBeCloseTo(1.02);
    expect(starts[3]).toBeCloseTo(1.52);
  });

  it("streams chunks from a live SpeechFeed in order as deltas arrive", async () => {
    const spoken: string[] = [];
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      spoken.push((JSON.parse(String(init?.body)) as { input: string }).input);
      return new Response(streamOf([pcmBytes(6_000)]), { headers: { "X-Sample-Rate": "24000" } });
    });

    const feed = new SpeechFeed();
    const queue = new PcmQueue();
    const speaking = speakSpeechFeedWithPocketTts(feed, {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      queue,
    });

    feed.push("One. ");
    await new Promise((resolve) => setTimeout(resolve, 15));
    feed.push("Two");
    feed.finish();
    await new Promise((resolve) => setTimeout(resolve, 15));
    FakeContext.last!.currentTime = 5;

    const result = await speaking;
    expect(result).toEqual({ chunksSpoken: 2, stopped: false });
    expect(spoken).toEqual(["One.", "Two."]);
  });

  it("stops playback immediately mid-reply and never requests remaining chunks", async () => {
    const controller = new AbortController();
    const requested: string[] = [];
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      requested.push((JSON.parse(String(init?.body)) as { input: string }).input);
      let chunkNumber = 0;
      const body = new ReadableStream<Uint8Array>({
        async pull(streamController) {
          chunkNumber += 1;
          if (chunkNumber === 1) {
            streamController.enqueue(pcmBytes(12_000));
            return;
          }
          // Pause on chunk 2 until aborted (simulating mid-sentence stop).
          await new Promise<void>((resolve) => {
            init?.signal?.addEventListener("abort", () => resolve(), { once: true });
          });
          streamController.close();
        },
      });
      return new Response(body, { headers: { "X-Sample-Rate": "24000" } });
    });

    const queue = new PcmQueue();
    const playing = speakChunksWithPocketTts(["First sentence.", "Second sentence.", "Third sentence."], {
      fetchImpl: fetchImpl as unknown as typeof fetch,
      queue,
      signal: controller.signal,
      onFirstAudio: () => {
        controller.abort();
      },
    });

    const result = await playing;
    expect(result.stopped).toBe(true);
    expect(requested).toEqual(["First sentence."]);
    expect(queue.playing).toBe(false);
    expect(FakeContext.last!.started.every((source) => source.stopped)).toBe(true);
  });

  it("collectSpeech gathers all streamed samples and bounds input to HELPER_MAX_SPEECH_CHARS", async () => {
    const fetchImpl = vi.fn(async () => new Response(streamOf([new Uint8Array(8)]), { headers: { "X-Sample-Rate": "24000" } }));
    const stream = await helperSpeechStream("x".repeat(7_000), { fetchImpl: fetchImpl as unknown as typeof fetch });
    const body = JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body)) as { input: string };
    expect(body.input).toHaveLength(HELPER_MAX_SPEECH_CHARS);
    const collected = await collectSpeech(stream);
    expect(collected.samples).toHaveLength(4);
    expect(collected.sampleRate).toBe(24_000);
  });

  it("leaves natural phrasing untouched and defaults to af_heart when using Kokoro engines", async () => {
    const fetchImpl = vi.fn(async () => new Response(streamOf([new Uint8Array(4)]), { headers: { "X-Sample-Rate": "24000" } }));
    await helperSpeechStream("On 2026-09-26, 50% passed.", {
      engine: "kokoro-chunked",
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const body = JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body)) as {
      input: string;
      voice: string;
      engine: string;
    };
    expect(body).toEqual({
      input: "On 2026-09-26, 50% passed.",
      voice: DEFAULT_KOKORO_VOICE,
      engine: "kokoro-chunked",
    });
  });
});

describe("voice-helper.py and client stay in sync", () => {
  it("shares the exact port, max speech length, engines, and voice lists", () => {
    const script = readFileSync(path.resolve(process.cwd(), "voice-helper/voice-helper.py"), "utf8");
    const voicesBlock = script.match(/^VOICES = \(([\s\S]*?)\)/m)?.[1] ?? "";
    const accepted = [...voicesBlock.matchAll(/"([a-z_]+)"/g)].map((match) => match[1]);
    for (const voice of HELPER_VOICES) expect(accepted).toContain(voice);

    const kokoroBlock = script.match(/^KOKORO_VOICES = \(([\s\S]*?)\)/m)?.[1] ?? "";
    const acceptedKokoro = [...kokoroBlock.matchAll(/"([a-z_]+)"/g)].map((match) => match[1]);
    for (const voice of KOKORO_VOICES) expect(acceptedKokoro).toContain(voice);

    for (const engine of SPEECH_ENGINES) expect(script).toContain(`"${engine.id}"`);
    expect(script).toContain(`DEFAULT_PORT = ${DEFAULT_VOICE_HELPER_PORT}`);
    expect(script).toContain(`MAX_SPEECH_CHARS = ${HELPER_MAX_SPEECH_CHARS.toLocaleString("en").replace(",", "_")}`);
  });
});

describe("voiceHelperPortFrom", () => {
  it("uses the default port unless the launcher handed over a valid one", () => {
    expect(VOICE_HELPER_PORT).toBe(DEFAULT_VOICE_HELPER_PORT);
    expect(voiceHelperPortFrom(undefined)).toBe(DEFAULT_VOICE_HELPER_PORT);
    expect(voiceHelperPortFrom("")).toBe(DEFAULT_VOICE_HELPER_PORT);
    expect(voiceHelperPortFrom("18240")).toBe(18240);
    for (const bad of ["abc", "0", "70000", "1.5"]) expect(voiceHelperPortFrom(bad)).toBe(DEFAULT_VOICE_HELPER_PORT);
  });
});
