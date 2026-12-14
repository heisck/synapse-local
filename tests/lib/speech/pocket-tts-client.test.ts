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
  helperSpeechStream,
  helperStartCommand,
  pcm16ToFloat32,
  prepareForPocket,
  probeVoiceHelper,
  readPcm16,
  readSpeechFrames,
  sampleRateOf,
} from "@/lib/speech/pocket-tts-client";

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
    return { sampleRate, duration: length / sampleRate, getChannelData: () => new Float32Array(length) };
  }
  createBufferSource() {
    return new FakeSource(this);
  }
  suspend() {
    this.state = "suspended";
    return Promise.resolve();
  }
  resume() {
    this.state = "running";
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

    const err = await helperSpeechStream("Hello.", {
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

describe("PcmQueue and speech requests", () => {
  it("includes sentence pauses in the lesson clock without adding to an existing wait", () => {
    const queue = new PcmQueue();
    const samples = new Float32Array(24000);
    queue.enqueue(samples, 24000);
    queue.enqueue(samples, 24000, 0.5);
    const lesson = FakeContext.last!;
    expect(lesson.started[1].startedAt).toBeCloseTo(1.52);
    lesson.currentTime = 6;
    queue.enqueue(samples, 24000, 0.5);
    expect(lesson.started[2].startedAt).toBeCloseTo(6.02);
  });

  it("preserves breaths on replay and stops both clocks if interrupted", async () => {
    const queue = new PcmQueue(vi.fn());
    queue.enqueue(new Float32Array(24000), 24000);
    queue.enqueue(new Float32Array(24000), 24000, 0.5);
    const lesson = FakeContext.last!;
    lesson.started.forEach(source => source.onended?.());
    const replay = queue.replayRecent();
    await vi.waitFor(() => expect(FakeContext.last).not.toBe(lesson));
    const repeat = FakeContext.last!;
    expect(repeat.started[1].startedAt).toBeCloseTo(1.52);
    queue.stop();
    await replay;
    expect(repeat.started.every(source => source.stopped)).toBe(true);
    expect(queue.isPaused).toBe(false);
    queue.enqueue(new Float32Array(24000), 24000);
    expect(lesson.state).toBe("running");
  });

  it("holds the lesson clock through incoming chunks and a long pause without timing out", async () => {
    vi.useFakeTimers();
    try {
      const queue = new PcmQueue();
      queue.enqueue(new Float32Array(24000), 24000);
      const context = FakeContext.last!;
      const done = vi.fn();
      const drained = queue.drained().then(done);
      await queue.pause();
      queue.enqueue(new Float32Array(24000), 24000);
      await vi.advanceTimersByTimeAsync(15000);
      expect(context.state).toBe("suspended");
      expect(done).not.toHaveBeenCalled();
      expect(queue.remainingSeconds).toBeCloseTo(2.02);
      await queue.resume();
      expect(context.state).toBe("running");
      context.currentTime = 3;
      await vi.advanceTimersByTimeAsync(50);
      await drained;
    } finally {
      vi.useRealTimers();
    }
  });

  it("replays only the last ten seconds heard, then returns to the paused lesson", async () => {
    const changed = vi.fn();
    const queue = new PcmQueue(changed);
    for (let i = 0; i < 4; i++) queue.enqueue(new Float32Array(4 * 24000), 24000);
    const lesson = FakeContext.last!;
    lesson.currentTime = 12.02;
    lesson.started.slice(0, 3).forEach(source => source.onended?.());
    await queue.pause();
    const replay = queue.replayRecent();
    await vi.waitFor(() => expect(FakeContext.last).not.toBe(lesson));
    const repeat = FakeContext.last!;
    expect(repeat.started.map(source => source.buffer?.duration)).toEqual([2, 4, 4]);
    repeat.currentTime = 11;
    await replay;
    expect(lesson.state).toBe("suspended");
    expect(queue.remainingSeconds).toBeCloseTo(4);
    expect(changed).toHaveBeenLastCalledWith("paused");
    queue.stop();
    expect(changed).toHaveBeenLastCalledWith("empty");
    await queue.replayRecent();
    expect(FakeContext.last).toBe(repeat);
  });

  it("plays chunks back to back on one gapless timeline and drains when the clock passes the end", async () => {
    const queue = new PcmQueue();
    for (let i = 0; i < 4; i++) queue.enqueue(new Float32Array(12_000), 24_000);
    const starts = FakeContext.last!.started.map((source) => source.startedAt);
    expect(starts).toHaveLength(4);
    expect(starts[0]).toBeCloseTo(0.02);
    expect(starts[1]).toBeCloseTo(0.52);
    expect(starts[2]).toBeCloseTo(1.02);
    expect(starts[3]).toBeCloseTo(1.52);
    expect(queue.remainingSeconds).toBeCloseTo(2.02);

    const drained = queue.drained();
    FakeContext.last!.currentTime = 3;
    await drained;
    expect(queue.remainingSeconds).toBe(0);
  });

  it("stops every scheduled chunk and starts the next one fresh", () => {
    const queue = new PcmQueue();
    queue.enqueue(new Float32Array(24_000), 24_000);
    queue.enqueue(new Float32Array(24_000), 24_000);
    queue.stop();
    expect(FakeContext.last!.started.every((source) => source.stopped)).toBe(true);
    expect(queue.playing).toBe(false);
    queue.enqueue(new Float32Array(24_000), 24_000);
    expect(FakeContext.last!.started[2].startedAt).toBeCloseTo(0.02);
  });

  it("bounds the speech input to HELPER_MAX_SPEECH_CHARS and decodes the samples", async () => {
    const fetchImpl = vi.fn(async () => new Response(streamOf([new Uint8Array(8)]), { headers: { "X-Sample-Rate": "24000" } }));
    const stream = await helperSpeechStream("x".repeat(7_000), { fetchImpl: fetchImpl as unknown as typeof fetch });
    const body = JSON.parse(String((fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body)) as { input: string; voice: string };
    expect(body.input).toHaveLength(HELPER_MAX_SPEECH_CHARS);
    expect(body.voice).toBe(DEFAULT_HELPER_VOICE);
    expect(await all(stream.chunks)).toHaveLength(4);
    expect(stream.sampleRate).toBe(24_000);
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
