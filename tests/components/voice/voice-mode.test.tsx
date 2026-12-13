// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { KEEP_TEACHING_PAUSE_MS, MAX_KEPT_GOING_TURNS, VoiceMode, askedTheLearner, handedOverToTheLearner, nextLessonStep, promisedToGoOn, type LessonReplyFacts } from "@/components/voice/voice-mode";
import { FRAMED_SPEECH_TYPE } from "@/lib/speech/pocket-tts-client";
import { CURTAIN_DELAY_MS, CURTAIN_RETRY_LINGER_MS } from "@/components/workspace/use-build-curtain";
import type { StartLocalMicVadOptions, VadHandle } from "@/lib/voice/local-mic-vad";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";
import { KEEP_TEACHING_PROMPT, STALLED_LESSON_PROMPT } from "@/lib/tools/lesson-pacing";

function frameBytes(kind: number, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + payload.length);
  out[0] = kind;
  new DataView(out.buffer).setUint32(1, payload.length);
  out.set(payload, 5);
  return out;
}

function makeFakeAudioContext() {
  return class FakeAudioContext {
    state = "running";
    currentTime = 0;
    destination = {};
    createBuffer(_ch: number, len: number, sampleRate: number) {
      const data = new Float32Array(len);
      return {
        duration: len / sampleRate,
        getChannelData: () => data,
      };
    }
    createBufferSource() {
      const source = {
        buffer: null as unknown,
        connect: vi.fn(),
        start: vi.fn(() => {
          setTimeout(() => source.onended?.(), 5);
        }),
        stop: vi.fn(),
        onended: null as (() => void) | null,
      };
      return source;
    }
    resume = vi.fn(async () => {});
    close = vi.fn(async () => {});
  };
}

/** An event named "hang" leaves the stream open, as a provider still writing, until the request is aborted. */
function sseStream(events: Array<{ event: string; data: unknown }>, signal?: AbortSignal | null): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const item of events) {
        if (item.event === "hang") {
          signal?.addEventListener("abort", () => controller.error(new DOMException("Aborted", "AbortError")), { once: true });
          return;
        }
        controller.enqueue(encoder.encode(`event: ${item.event}\ndata: ${JSON.stringify(item.data)}\n\n`));
      }
      controller.close();
    },
  });
}

function makeFakeStream(): MediaStream {
  const track = { stop: vi.fn() } as unknown as MediaStreamTrack;
  return { getTracks: () => [track] } as unknown as MediaStream;
}

describe("VoiceMode", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  it("runs a hands-free utterance through STT, SSE streaming, shown block compaction, and turn callbacks", async () => {
    let vadOptions: StartLocalMicVadOptions | undefined;
    const vadHandle: VadHandle = {
      start: vi.fn(),
      pause: vi.fn(),
      destroy: vi.fn(),
    };
    const fakeStream = makeFakeStream();
    const openMic = vi.fn(async () => fakeStream);
    const startVad = vi.fn(async (options: StartLocalMicVadOptions) => {
      vadOptions = options;
      return vadHandle;
    });

    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/v1/audio/transcriptions")) {
        return new Response(JSON.stringify({ text: "Show me a loop" }), { status: 200 });
      }
      if (url === "/api/conversation/stream") {
        return new Response(
          sseStream([
            { event: "text", data: { text: "Here is one.\n\n```ts\nfor (let i = 0; i < 3; i++) {}\n```" } },
            { event: "done", data: { sessionId: "sess-voice-1" } },
          ]),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        );
      }
      // Speech helper unreachable during test -> graceful speechWarning, text still kept.
      throw new Error("connect ECONNREFUSED");
    }) as unknown as typeof fetch;

    const onSessionIdChange = vi.fn();
    const onTurnComplete = vi.fn();

    const { unmount } = render(
      <VoiceMode
        providerId="claude-code"
        model="haiku"
        voice="eponine"
        origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }}
        onSessionIdChange={onSessionIdChange}
        onTurnComplete={onTurnComplete}
        onClose={vi.fn()}
        openMic={openMic}
        startVad={startVad}
        fetchImpl={fetchImpl}
      />,
    );

    await waitFor(() => expect(startVad).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("voice-mascot").getAttribute("data-compact")).toBe("false");
    expect(screen.getByRole("button", { name: "Hold to talk" })).toBeTruthy();

    fireEvent.click(screen.getByTestId("voice-menu-button"));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));

    await act(async () => {
      vadOptions!.onUtterance(new Float32Array(3200));
    });

    await waitFor(() => expect(onTurnComplete).toHaveBeenCalledTimes(1));
    expect(onSessionIdChange).toHaveBeenCalledWith("sess-voice-1", { partsMode: false });
    expect(onTurnComplete).toHaveBeenCalledWith({
      userText: "Show me a loop",
      assistantText: "Here is one.\n\n```ts\nfor (let i = 0; i < 3; i++) {}\n```",
      shown: "```ts\nfor (let i = 0; i < 3; i++) {}\n```",
    });
    // The learner's words fold away once the reply shows; the Transcript button brings them back.
    expect(screen.queryByText("Show me a loop")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Transcript" }));
    expect(screen.getByText("Show me a loop")).toBeTruthy();
    expect(screen.getByTestId("voice-mascot").getAttribute("data-compact")).toBe("true");
    expect(screen.getByLabelText("On screen").textContent).toContain("for (let i = 0; i < 3; i++) {}");

    unmount();
    expect(vadHandle.destroy).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(fakeStream.getTracks()[0].stop).toHaveBeenCalledTimes(1));
  });

  it("aborts in-flight stream on barge-in without showing an error and supports mute + hold-to-talk", async () => {
    let vadOptions: StartLocalMicVadOptions | undefined;
    const vadHandle: VadHandle = { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() };
    let aborted = false;

    const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/v1/audio/transcriptions")) {
        return Promise.resolve(new Response(JSON.stringify({ text: "Hold question" }), { status: 200 }));
      }
      if (url === "/api/conversation/stream") {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => {
              aborted = true;
              reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true },
          );
        });
      }
      return Promise.reject(new Error("unexpected fetch"));
    }) as unknown as typeof fetch;

    render(
      <VoiceMode
        providerId="claude-code"
        model="haiku"
        voice="eponine"
        origin="http://localhost:3000"
        helperProbe={{ status: "unreachable" }}
        onClose={vi.fn()}
        openMic={async () => makeFakeStream()}
        startVad={async (options) => {
          vadOptions = options;
          return vadHandle;
        }}
        fetchImpl={fetchImpl}
      />,
    );

    await waitFor(() => expect(vadOptions).toBeDefined());
    // Offline helper banner is shown.
    expect(screen.getByText(/Voice helper offline/i)).toBeTruthy();

    // Hold to talk is enabled by default on open.
    const holdBtn = screen.getByRole("button", { name: "Hold to talk" });

    // Hold button, feed audio frame, release -> triggers STT + /api/conversation/stream.
    fireEvent.pointerDown(holdBtn, { button: 0, pointerId: 1 });
    vadOptions!.onHeldAudio(new Float32Array(3200));
    fireEvent.pointerUp(holdBtn, { pointerId: 1 });

    await waitFor(() => expect(aborted).toBe(false));
    await waitFor(() =>
      expect(fetchImpl).toHaveBeenCalledWith(
        "/api/conversation/stream",
        expect.objectContaining({ method: "POST" }),
      ),
    );
    const turnCall = vi.mocked(fetchImpl).mock.calls.find(([url]) => url === "/api/conversation/stream");
    expect(JSON.parse(String(turnCall?.[1]?.body)).quizAfterTopic).toBe(false);

    // Barge-in aborts the in-flight request cleanly without entering error state.
    act(() => {
      vadOptions!.onBargeIn();
    });
    expect(aborted).toBe(true);

    // Mute and unmute toggle VAD pause/start.
    fireEvent.click(screen.getByRole("button", { name: "Mute microphone" }));
    expect(vadHandle.pause).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Unmute microphone" }));
    expect(vadHandle.start).toHaveBeenCalledTimes(1);
  });

  it("clears the live words of speech cut off by a mute (review, 2026-12-12)", async () => {
    let vadOptions: StartLocalMicVadOptions | undefined;
    const vadHandle: VadHandle = { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() };
    const fetchImpl = vi.fn((input: RequestInfo | URL) =>
      String(input).endsWith("/v1/audio/transcriptions")
        ? Promise.resolve(new Response(JSON.stringify({ text: "half a question" }), { status: 200 }))
        : Promise.reject(new Error("unexpected fetch")),
    ) as unknown as typeof fetch;
    render(
      <VoiceMode
        providerId="claude-code"
        model="haiku"
        voice="eponine"
        origin="http://localhost:3000"
        helperProbe={{ status: "unreachable" }}
        onClose={vi.fn()}
        openMic={async () => makeFakeStream()}
        startVad={async (options) => {
          vadOptions = options;
          return vadHandle;
        }}
        fetchImpl={fetchImpl}
      />,
    );
    await waitFor(() => expect(vadOptions?.speechSoFar).toBeDefined());
    const live = vadOptions!.speechSoFar!;
    act(() => {
      live.start();
      live.frame(new Float32Array(16_000));
    });
    await waitFor(() => expect(screen.getByText("half a question")).toBeTruthy());

    fireEvent.click(screen.getByRole("button", { name: "Mute microphone" }));
    expect(live.active).toBe(false);
    expect(screen.queryByText("half a question")).toBeNull();
  });

  it("shows a clear error message when microphone permission is denied", async () => {
    render(
      <VoiceMode
        providerId="claude-code"
        model="haiku"
        voice="eponine"
        origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }}
        onClose={vi.fn()}
        openMic={async () => {
          throw new Error("Permission denied");
        }}
        startVad={vi.fn()}
        fetchImpl={vi.fn() as unknown as typeof fetch}
      />,
    );

    await waitFor(() => expect(screen.getByText("Permission denied")).toBeTruthy());
  });

  it("plays framed TTS with unit marks for ReadAlongText and handles SSE error events", async () => {
    vi.stubGlobal("AudioContext", makeFakeAudioContext());
    let vadOptions: StartLocalMicVadOptions | undefined;
    let turnNumber = 0;

    const unitZero = new Uint8Array(4);
    new DataView(unitZero.buffer).setUint32(0, 0);
    const pcm = new Uint8Array(4800); // 100 ms of 24 kHz s16le
    const framedBody = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(frameBytes(0x4d, unitZero));
        controller.enqueue(frameBytes(0x41, pcm));
        controller.close();
      },
    });

    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/v1/audio/transcriptions")) {
        return new Response(JSON.stringify({ text: "Hi" }), { status: 200 });
      }
      if (url === "/api/conversation/stream") {
        turnNumber += 1;
        if (turnNumber === 1) {
          return new Response(
            sseStream([
              { event: "text", data: { text: "Hello learner." } },
              { event: "done", data: { sessionId: "s-1" } },
            ]),
            { status: 200, headers: { "Content-Type": "text/event-stream" } },
          );
        }
        return new Response(
          sseStream([{ event: "error", data: { message: "Provider crashed" } }]),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        );
      }
      if (url.endsWith("/v1/audio/speech")) {
        return new Response(framedBody, {
          status: 200,
          headers: { "Content-Type": FRAMED_SPEECH_TYPE, "X-Sample-Rate": "24000" },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;

    const onTurnComplete = vi.fn();
    render(
      <VoiceMode
        providerId="claude-code"
        model="haiku"
        voice="eponine"
        origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }}
        onTurnComplete={onTurnComplete}
        onClose={vi.fn()}
        openMic={async () => makeFakeStream()}
        startVad={async (opts) => {
          vadOptions = opts;
          return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() };
        }}
        fetchImpl={fetchImpl}
      />,
    );

    await waitFor(() => expect(vadOptions).toBeDefined());
    fireEvent.click(screen.getByTestId("voice-menu-button"));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));

    await act(async () => {
      vadOptions!.onUtterance(new Float32Array(3200));
    });

    await waitFor(() => expect(onTurnComplete).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId("reply-words").textContent).toContain("Hello learner.");

    // Second turn emits SSE error and surfaces the message.
    await act(async () => {
      vadOptions!.onUtterance(new Float32Array(3200));
    });
    await waitFor(() => expect(screen.getByText("Provider crashed")).toBeTruthy());
    // As a toast over the page, closed by the learner.
    expect(screen.getByRole("alert").textContent).toContain("Provider crashed");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    await waitFor(() => expect(screen.queryByText("Provider crashed")).toBeNull());
  });

  it("ignores empty transcripts, surfaces STT errors, and aborts in-flight STT when starting hold-to-talk", async () => {
    let vadOptions: StartLocalMicVadOptions | undefined;
    let sttAborted = false;
    let sttCall = 0;

    const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/v1/audio/transcriptions")) {
        sttCall += 1;
        if (sttCall === 1) {
          return Promise.resolve(new Response(JSON.stringify({ text: " ... " }), { status: 200 }));
        }
        if (sttCall === 2) {
          return Promise.resolve(new Response(JSON.stringify({ error: "STT failed" }), { status: 500 }));
        }
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => {
              sttAborted = true;
              reject(new DOMException("Aborted", "AbortError"));
            },
            { once: true },
          );
        });
      }
      return Promise.reject(new Error("should not call conversation stream"));
    }) as unknown as typeof fetch;

    render(
      <VoiceMode
        providerId="claude-code"
        model="haiku"
        voice="eponine"
        origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }}
        onClose={vi.fn()}
        openMic={async () => makeFakeStream()}
        startVad={async (opts) => {
          vadOptions = opts;
          return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() };
        }}
        fetchImpl={fetchImpl}
      />,
    );

    await waitFor(() => expect(vadOptions).toBeDefined());
    fireEvent.click(screen.getByTestId("voice-menu-button"));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));

    // 1. Empty / punctuation transcript returns silently to listening.
    await act(async () => {
      vadOptions!.onUtterance(new Float32Array(3200));
    });
    await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Listening, just talk")).toBeTruthy();

    // 2. STT HTTP failure displays error message.
    await act(async () => {
      vadOptions!.onUtterance(new Float32Array(3200));
    });
    await waitFor(() => expect(screen.getByText(/STT failed/)).toBeTruthy());

    // 3. Switch to Hold to talk, start transcribing via utterance, then start a new hold -> aborts STT.
    fireEvent.click(screen.getByTestId("voice-menu-button"));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));
    const holdBtn = screen.getByRole("button", { name: "Hold to talk" });

    act(() => {
      vadOptions!.onUtterance(new Float32Array(3200));
    });
    await waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(3));
    fireEvent.pointerDown(holdBtn, { button: 0, pointerId: 1 });
    expect(sttAborted).toBe(true);
  });

  it("waits for full reply and sends one unchunked request without units for kokoro-unchunked", async () => {
    vi.stubGlobal("AudioContext", makeFakeAudioContext());
    let vadOptions: StartLocalMicVadOptions | undefined;
    const speechBodies: Array<{ input: string; voice: string; engine?: string; units?: string[] }> = [];

    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/v1/audio/transcriptions")) {
        return new Response(JSON.stringify({ text: "Tell me two things" }), { status: 200 });
      }
      if (url === "/api/conversation/stream") {
        return new Response(
          sseStream([
            { event: "text", data: { text: "First sentence. " } },
            { event: "text", data: { text: "Second sentence." } },
            { event: "done", data: { sessionId: "s-kokoro" } },
          ]),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        );
      }
      if (url.endsWith("/v1/audio/speech")) {
        speechBodies.push(JSON.parse(String(init?.body)));
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new Uint8Array(4800));
              controller.close();
            },
          }),
          { status: 200, headers: { "Content-Type": "audio/pcm", "X-Sample-Rate": "24000" } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;

    const onTurnComplete = vi.fn();
    render(
      <VoiceMode
        providerId="claude-code"
        model="haiku"
        voice="af_heart"
        speechEngine="kokoro-unchunked"
        origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }}
        onTurnComplete={onTurnComplete}
        onClose={vi.fn()}
        openMic={async () => makeFakeStream()}
        startVad={async (opts) => {
          vadOptions = opts;
          return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() };
        }}
        fetchImpl={fetchImpl}
      />,
    );

    await waitFor(() => expect(vadOptions).toBeDefined());
    fireEvent.click(screen.getByTestId("voice-menu-button"));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));

    await act(async () => {
      vadOptions!.onUtterance(new Float32Array(3200));
    });

    await waitFor(() => expect(onTurnComplete).toHaveBeenCalledTimes(1));
    expect(speechBodies).toEqual([
      {
        input: "First sentence. Second sentence.",
        voice: "af_heart",
        engine: "kokoro-unchunked",
      },
    ]);
  });

  it("applies AI workspace tool SSE events (show_page, set_layout, set_viewport) live without speaking tool JSON", async () => {
    vi.stubGlobal("AudioContext", makeFakeAudioContext());
    let vadOptions: StartLocalMicVadOptions | undefined;
    const spokenTexts: string[] = [];

    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/v1/audio/transcriptions")) {
        return new Response(JSON.stringify({ text: "Show page 12 on the left and zoom Example 1" }), { status: 200 });
      }
      if (url.includes("/api/workstations/") && /\/pages\/\d+$/.test(url)) {
        return new Response(
          JSON.stringify({
            analysis: { page: 12, mode: "digital-crop", elements: [] },
          }),
          { status: 200 },
        );
      }
      if (url === "/api/conversation/stream") {
        return new Response(
          sseStream([
            { event: "tool", data: { type: "show_page", page: 12, workstationId: "ws-1" } },
            { event: "tool", data: { type: "set_layout", layout: "visual-left", size: "balanced", showText: true } },
            {
              event: "tool",
              data: {
                type: "set_viewport",
                zoom: 2.2,
                panX: 0.1,
                panY: -0.2,
                focusElementId: "example_1",
                focusBox: { x: 0.12, y: 0.45, width: 0.5, height: 0.25 },
              },
            },
            { event: "text", data: { text: "Here is Example 1 on page 12." } },
            { event: "done", data: { sessionId: "s-tools" } },
          ]),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        );
      }
      if (url.endsWith("/v1/audio/speech")) {
        const body = JSON.parse(String(init?.body)) as { input: string };
        spokenTexts.push(body.input);
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              controller.enqueue(new Uint8Array(4800));
              controller.close();
            },
          }),
          { status: 200, headers: { "Content-Type": "audio/pcm", "X-Sample-Rate": "24000" } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;

    const onWorkstationPageChange = vi.fn();
    render(
      <VoiceMode
        providerId="codex"
        model="gpt-5.4-mini"
        voice="eponine"
        origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }}
        activeWorkstation={{
          id: "ws-1",
          name: "Physiology II",
          filePath: "/tmp/phys.pdf",
          format: "pdf",
          fingerprint: "a".repeat(64),
          pageCount: 30,
          currentPage: 1,
          active: true,
          createdAt: "2026-11-18T00:00:00Z",
          lastOpenedAt: "2026-11-18T00:00:00Z",
        }}
        onWorkstationPageChange={onWorkstationPageChange}
        onClose={vi.fn()}
        openMic={async () => makeFakeStream()}
        startVad={async (opts) => {
          vadOptions = opts;
          return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() };
        }}
        fetchImpl={fetchImpl}
      />,
    );

    await waitFor(() => expect(vadOptions).toBeDefined());
    fireEvent.click(screen.getByTestId("voice-menu-button"));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));

    await act(async () => {
      vadOptions!.onUtterance(new Float32Array(3200));
    });

    await waitFor(() => expect(onWorkstationPageChange).toHaveBeenCalledWith(12));
    // The page change is the stream's first event; the zoom and the speech fetch come after it, so wait for them too
    // (read at once, they failed about one full-suite run in two under load).
    await waitFor(() => {
      expect(screen.getByTestId("slide-viewer").getAttribute("data-page")).toBe("12");
      expect(screen.getByTestId("focused-element-box")).toBeTruthy();
      expect(spokenTexts).toEqual(["Here is Example one on page twelve."]);
    });
  });

  it("holds slide changes and zooms to the voice, in the order they were called (chunk 33)", async () => {
    // The shared fake's clock stands still; held commands run when the audio clock passes their chunk's end.
    const startedAt = performance.now();
    vi.stubGlobal("AudioContext", class extends makeFakeAudioContext() {
      constructor() {
        super();
        Object.defineProperty(this, "currentTime", { get: () => (performance.now() - startedAt) / 1000 });
      }
    });
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    let vadOptions: StartLocalMicVadOptions | undefined;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/v1/audio/transcriptions")) return new Response(JSON.stringify({ text: "Go on" }), { status: 200 });
      if (url.includes("/api/workstations/") && /\/pages\/\d+$/.test(url)) {
        return new Response(JSON.stringify({ analysis: { page: 12, mode: "digital-crop", elements: [] } }), { status: 200 });
      }
      if (url === "/api/conversation/stream") {
        return new Response(sseStream([
          { event: "text", data: { text: "That was slide eleven. " } },
          { event: "tool", data: { type: "show_page", page: 12, workstationId: "ws-1" } },
          { event: "tool", data: { type: "set_viewport", zoom: 2.2, panX: 0.1, panY: -0.2, focusElementId: "example_1", focusBox: { x: 0.12, y: 0.45, width: 0.5, height: 0.25 } } },
          { event: "text", data: { text: "Here is Example 1 on page 12." } },
          { event: "done", data: { sessionId: "s-held" } },
        ]), { status: 200, headers: { "Content-Type": "text/event-stream" } });
      }
      if (url.endsWith("/v1/audio/speech")) {
        return new Response(new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(4800)); c.close(); } }),
          { status: 200, headers: { "Content-Type": "audio/pcm", "X-Sample-Rate": "24000" } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;
    const onWorkstationPageChange = vi.fn();
    render(
      <VoiceMode providerId="claude-code" model="haiku" voice="eponine" origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }}
        activeWorkstation={{ id: "ws-1", name: "Compilers", filePath: "/tmp/c.pdf", format: "pdf", fingerprint: "b".repeat(64), pageCount: 30,
          currentPage: 11, active: true, createdAt: "2026-12-10T00:00:00Z", lastOpenedAt: "2026-12-10T00:00:00Z" }}
        onWorkstationPageChange={onWorkstationPageChange} onClose={vi.fn()} openMic={async () => makeFakeStream()}
        startVad={async (opts) => { vadOptions = opts; return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() }; }}
        fetchImpl={fetchImpl} />,
    );
    await waitFor(() => expect(vadOptions).toBeDefined());
    fireEvent.click(screen.getByTestId("voice-menu-button"));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));
    await act(async () => { vadOptions!.onUtterance(new Float32Array(3200)); });

    // Both wait for the words before them, then run in order: the zoom is not undone by the slide change before it.
    await waitFor(() => expect(onWorkstationPageChange).toHaveBeenCalledWith(12), { timeout: 4000 });
    expect(info).toHaveBeenCalledWith("[voice-mode] slide change held for speech", { type: "show_page", at: "That was slide eleven.".length });
    expect(info).toHaveBeenCalledWith("[voice-mode] slide change held for speech", { type: "set_viewport", at: "That was slide eleven.".length });
    await waitFor(() => expect(screen.getByTestId("focused-element-box")).toBeTruthy());
    expect(screen.getByTestId("slide-viewer").getAttribute("data-page")).toBe("12");
  });

  it("lets the learner turn the slides off in one click: they stay off when the tutor turns the page, and the turn says so", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    let vadOptions: StartLocalMicVadOptions | undefined;
    const bodies: Array<Record<string, unknown>> = [];
    const slideTurns: unknown[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/workspace/slides?session=ws-1") {
        slideTurns.push(JSON.parse(String(init?.body)));
        return new Response(null, { status: 204 });
      }
      if (url.endsWith("/v1/audio/transcriptions")) return new Response(JSON.stringify({ text: "Go on" }), { status: 200 });
      if (url.includes("/api/workstations/") && /\/pages\/\d+$/.test(url)) {
        return new Response(JSON.stringify({ analysis: { page: 12, mode: "digital-crop", elements: [] } }), { status: 200 });
      }
      if (url === "/api/conversation/stream") {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response(sseStream([
          { event: "tool", data: { type: "show_page", page: 12, workstationId: "ws-1", keepHidden: true } },
          { event: "done", data: { sessionId: "s-hidden" } },
        ]), { status: 200, headers: { "Content-Type": "text/event-stream" } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;
    const onWorkstationPageChange = vi.fn();
    // As the app mounts it: the options, Slides first, live in the navigation rail.
    const slot = document.createElement("div");
    document.body.appendChild(slot);
    render(
      <VoiceMode providerId="claude-code" model="haiku" voice="eponine" origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }}
        controlsInNavigation navigationSlot={slot} onOpenNavigation={vi.fn()}
        activeWorkstation={{ id: "ws-1", name: "Compilers", filePath: "/tmp/c.pdf", format: "pdf", fingerprint: "b".repeat(64), pageCount: 30,
          currentPage: 11, active: true, createdAt: "2026-12-10T00:00:00Z", lastOpenedAt: "2026-12-10T00:00:00Z" }}
        onWorkstationPageChange={onWorkstationPageChange} onClose={vi.fn()} openMic={async () => makeFakeStream()}
        startVad={async (opts) => { vadOptions = opts; return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() }; }}
        fetchImpl={fetchImpl} />,
    );
    await waitFor(() => expect(vadOptions).toBeDefined());
    expect(screen.getByTestId("slide-viewer")).toBeTruthy();
    // One click on the rail's Slides switch, with no menu to open.
    const slides = within(slot).getByTestId("slides-toggle");
    expect(slides.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(slides);
    expect(screen.queryByTestId("slide-viewer")).toBeNull();
    expect(within(slot).getByTestId("slides-toggle").getAttribute("aria-checked")).toBe("false");
    expect(JSON.parse(window.localStorage.getItem("synapse-local-voice-screen") ?? "{}").hideSlides).toBe(true);
    // A reply already running hears of it at once, not at the next request (r4 eval).
    await waitFor(() => expect(slideTurns).toEqual([{ hidden: true }]));
    fireEvent.click(within(slot).getByRole("menuitemcheckbox", { name: /Hands-free/i }));
    await act(async () => { vadOptions!.onUtterance(new Float32Array(3200)); });

    await waitFor(() => expect(onWorkstationPageChange).toHaveBeenCalledWith(12));
    expect(bodies[0]!.workspaceView).toMatchObject({ viewerVisible: false, slidesHiddenByLearner: true });
    expect(screen.queryByTestId("slide-viewer")).toBeNull();
    // The same switch brings them back, on the page the lesson reached.
    fireEvent.click(within(slot).getByTestId("slides-toggle"));
    await waitFor(() => expect(screen.getByTestId("slide-viewer").getAttribute("data-page")).toBe("12"));
    expect(slideTurns).toEqual([{ hidden: true }, { hidden: false }]);
    slot.remove();
  });

  it("brings the slide box back onto a board with boxes when the learner turns Slides on again (review)", async () => {
    const box = { id: "a", kind: "text", title: "", content: "Tokens", cell: { column: 1, row: 0, columnSpan: 1, rowSpan: 1 } };
    const hiddenSlide = { id: "slide", kind: "slide", title: "", content: "", hidden: true, cell: { column: 0, row: 0, columnSpan: 1, rowSpan: 1 } };
    // The board as the server keeps it after a request made while Slides were off.
    const saved = { grid: { columns: 2, rows: 1 }, elements: [hiddenSlide, box] };
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/workspace/canvas?session=ws-1") return new Response(JSON.stringify({ canvas: saved }), { status: 200 });
      if (url === "/api/workspace/slides?session=ws-1") return new Response(null, { status: 204 });
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;
    const slot = document.createElement("div");
    document.body.appendChild(slot);
    render(
      <VoiceMode providerId="claude-code" model="haiku" voice="eponine" origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }} workspaceSessionKey="ws-1"
        controlsInNavigation navigationSlot={slot} onOpenNavigation={vi.fn()}
        activeWorkstation={{ id: "ws-1", name: "Compilers", filePath: "/tmp/c.pdf", format: "pdf", fingerprint: "b".repeat(64), pageCount: 30,
          currentPage: 1, active: true, createdAt: "2026-12-10T00:00:00Z", lastOpenedAt: "2026-12-10T00:00:00Z" }}
        onClose={vi.fn()} openMic={async () => makeFakeStream()}
        startVad={async () => ({ start: vi.fn(), pause: vi.fn(), destroy: vi.fn() })}
        fetchImpl={fetchImpl} />,
    );
    await waitFor(() => expect(document.querySelector('[data-canvas-element="a"]')).toBeTruthy());
    expect(document.querySelector('[data-canvas-element="slide"]')).toBeNull();
    fireEvent.click(within(slot).getByTestId("slides-toggle"));
    fireEvent.click(within(slot).getByTestId("slides-toggle"));
    await waitFor(() => expect(document.querySelector('[data-canvas-element="slide"]')).toBeTruthy());
    expect(document.querySelector('[data-canvas-element="a"]')).toBeTruthy();
    slot.remove();
  });

  it("holds the next part's boxes behind a held slide change, so they land with that slide and are measured as held (review)", async () => {
    const startedAt = performance.now();
    vi.stubGlobal("AudioContext", class extends makeFakeAudioContext() {
      constructor() {
        super();
        Object.defineProperty(this, "currentTime", { get: () => (performance.now() - startedAt) / 1000 });
      }
    });
    vi.spyOn(console, "info").mockImplementation(() => {});
    let vadOptions: StartLocalMicVadOptions | undefined;
    const acks: Array<{ requestId: string; scene: Record<string, unknown> }> = [];
    const nextBox = { id: "lexer", kind: "text", title: "", content: "The lexer cuts code into tokens", cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 } };
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/v1/audio/transcriptions")) return new Response(JSON.stringify({ text: "Go on" }), { status: 200 });
      if (url.startsWith("/api/workspace/canvas")) return new Response(JSON.stringify({ canvas: { grid: { columns: 1, rows: 1 }, elements: [] } }), { status: 200 });
      if (url === "/api/workspace/scene") {
        acks.push(JSON.parse(String(init?.body)));
        return new Response(null, { status: 204 });
      }
      if (url.includes("/api/workstations/") && /\/pages\/\d+$/.test(url)) {
        return new Response(JSON.stringify({ analysis: { page: 12, mode: "digital-crop", elements: [] } }), { status: 200 });
      }
      if (url === "/api/conversation/stream") {
        return new Response(sseStream([
          { event: "text", data: { text: "That was slide eleven, the parser, and it builds the tree. " } },
          { event: "tool", data: { type: "show_page", page: 12, workstationId: "ws-1" } },
          { event: "tool", data: { type: "set_canvas", canvas: { grid: { columns: 1, rows: 1 }, elements: [nextBox] } } },
          { event: "tool", data: { type: "inspect_scene", requestId: "m-1" } },
          { event: "text", data: { text: "Slide twelve is the lexer." } },
          { event: "done", data: { sessionId: "s-held-board" } },
        ]), { status: 200, headers: { "Content-Type": "text/event-stream" } });
      }
      if (url.endsWith("/v1/audio/speech")) {
        return new Response(new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(24000)); c.close(); } }),
          { status: 200, headers: { "Content-Type": "audio/pcm", "X-Sample-Rate": "24000" } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;
    let boxShownBeforeSlide: boolean | undefined;
    const onWorkstationPageChange = vi.fn(() => { boxShownBeforeSlide ??= Boolean(screen.queryByText("The lexer cuts code into tokens")); });
    render(
      <VoiceMode providerId="claude-code" model="haiku" voice="eponine" origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }}
        activeWorkstation={{ id: "ws-1", name: "Compilers", filePath: "/tmp/c.pdf", format: "pdf", fingerprint: "b".repeat(64), pageCount: 30,
          currentPage: 11, active: true, createdAt: "2026-12-10T00:00:00Z", lastOpenedAt: "2026-12-10T00:00:00Z" }}
        onWorkstationPageChange={onWorkstationPageChange} onClose={vi.fn()} openMic={async () => makeFakeStream()}
        startVad={async (opts) => { vadOptions = opts; return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() }; }}
        fetchImpl={fetchImpl} />,
    );
    await waitFor(() => expect(vadOptions).toBeDefined());
    fireEvent.click(screen.getByTestId("voice-menu-button"));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));
    await act(async () => { vadOptions!.onUtterance(new Float32Array(3200)); });

    await waitFor(() => expect(acks.find((ack) => ack.requestId === "m-1")).toBeDefined());
    expect(acks.find((ack) => ack.requestId === "m-1")!.scene).toMatchObject({ heldForVoice: true });
    await waitFor(() => expect(onWorkstationPageChange).toHaveBeenCalledWith(12), { timeout: 4000 });
    expect(boxShownBeforeSlide).toBe(false);
    await waitFor(() => expect(screen.getByText("The lexer cuts code into tokens")).toBeTruthy());
  });

  it("holds a board change behind a box control still waiting for the voice, so the cue runs before its box is replaced (review)", async () => {
    const startedAt = performance.now();
    vi.stubGlobal("AudioContext", class extends makeFakeAudioContext() {
      constructor() {
        super();
        Object.defineProperty(this, "currentTime", { get: () => (performance.now() - startedAt) / 1000 });
      }
    });
    const order: string[] = [];
    vi.spyOn(console, "info").mockImplementation((tag: unknown, detail?: unknown) => {
      if (tag === "[WidgetControl] ran") order.push(`cue ran; new box shown: ${Boolean(screen.queryByText("Tokens go to the parser"))}`);
      if (tag === "[WorkspaceCanvas] board change held for speech") order.push("board held");
      if (tag === "[WorkspaceCanvas] painted") order.push(`painted ${(detail as { boxes: number }).boxes}`);
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    let vadOptions: StartLocalMicVadOptions | undefined;
    const box = (id: string, content: string) => ({ id, kind: "text", title: "", content, cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 } });
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/v1/audio/transcriptions")) return new Response(JSON.stringify({ text: "Go on" }), { status: 200 });
      if (url.startsWith("/api/workspace/canvas")) return new Response(JSON.stringify({ canvas: { grid: { columns: 1, rows: 1 }, elements: [box("stages", "The lexer reads the code")] } }), { status: 200 });
      if (url === "/api/workspace/scene") return new Response(null, { status: 204 });
      if (url === "/api/conversation/stream") {
        return new Response(sseStream([
          { event: "text", data: { text: "Watch the lexer cut the code into tokens, one word at a time. " } },
          { event: "tool", data: { type: "control_element", id: "stages", command: { name: "scene", args: { n: 2 } } } },
          { event: "tool", data: { type: "set_canvas", canvas: { grid: { columns: 1, rows: 1 }, elements: [box("parser", "Tokens go to the parser")] } } },
          { event: "text", data: { text: "Next, the parser." } },
          { event: "done", data: { sessionId: "s-cue-then-board" } },
        ]), { status: 200, headers: { "Content-Type": "text/event-stream" } });
      }
      if (url.endsWith("/v1/audio/speech")) {
        return new Response(new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(24000)); c.close(); } }),
          { status: 200, headers: { "Content-Type": "audio/pcm", "X-Sample-Rate": "24000" } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;
    render(
      <VoiceMode providerId="claude-code" model="haiku" voice="eponine" origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }} workspaceSessionKey="ws-1"
        onClose={vi.fn()} openMic={async () => makeFakeStream()}
        startVad={async (opts) => { vadOptions = opts; return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() }; }}
        fetchImpl={fetchImpl} />,
    );
    await waitFor(() => expect(vadOptions).toBeDefined());
    await waitFor(() => expect(screen.getByText("The lexer reads the code")).toBeTruthy());
    fireEvent.click(screen.getByTestId("voice-menu-button"));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));
    await act(async () => { vadOptions!.onUtterance(new Float32Array(3200)); });

    await waitFor(() => expect(screen.getByText("Tokens go to the parser")).toBeTruthy(), { timeout: 4000 });
    const turnOrder = order.filter((line) => !line.startsWith("painted"));
    expect(turnOrder).toEqual(["board held", "cue ran; new box shown: false"]);
    await waitFor(() => expect(order).toContain("painted 1"));
    expect(warn).not.toHaveBeenCalledWith("[WidgetControl] box never appeared; control dropped", expect.anything());
  });

  it("lights a box added beside the boxes on screen as the voice reaches it, and the box the model points at (phase 7)", async () => {
    const startedAt = performance.now();
    vi.stubGlobal("AudioContext", class extends makeFakeAudioContext() {
      constructor() {
        super();
        Object.defineProperty(this, "currentTime", { get: () => (performance.now() - startedAt) / 1000 });
      }
    });
    const pointed: unknown[] = [];
    vi.spyOn(console, "info").mockImplementation((tag: unknown, detail?: unknown) => {
      if (tag === "[voice-mode] pointing at") pointed.push(detail);
    });
    let vadOptions: StartLocalMicVadOptions | undefined;
    const box = (id: string, content: string, row = 1) => ({ id, kind: "text", title: "", content, cell: { column: 1, row, columnSpan: 1, rowSpan: 1 } });
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith("/v1/audio/transcriptions")) return new Response(JSON.stringify({ text: "Show me an example" }), { status: 200 });
      if (url.startsWith("/api/workspace/canvas")) return new Response(JSON.stringify({ canvas: { grid: { columns: 1, rows: 2 }, elements: [box("rule", "Add the ones first")] } }), { status: 200 });
      if (url === "/api/workspace/scene") return new Response(null, { status: 204 });
      if (url === "/api/conversation/stream") {
        return new Response(sseStream([
          { event: "text", data: { text: "Here is a sum to try the rule on. " } },
          { event: "tool", data: { type: "set_canvas", canvas: { grid: { columns: 1, rows: 2 }, elements: [box("rule", "Add the ones first"), box("sum", "27 + 15", 2)] } } },
          { event: "text", data: { text: "Seven and five make twelve, so write the two and carry the one, as the rule says. " } },
          { event: "tool", data: { type: "control_element", id: "rule", point: true } },
          { event: "text", data: { text: "That is the whole trick." } },
          { event: "done", data: { sessionId: "s-point" } },
        ]), { status: 200, headers: { "Content-Type": "text/event-stream" } });
      }
      if (url.endsWith("/v1/audio/speech")) {
        return new Response(new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(24000)); c.close(); } }),
          { status: 200, headers: { "Content-Type": "audio/pcm", "X-Sample-Rate": "24000" } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;
    render(
      <VoiceMode providerId="claude-code" model="haiku" voice="eponine" origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }} workspaceSessionKey="ws-1"
        onClose={vi.fn()} openMic={async () => makeFakeStream()}
        startVad={async (opts) => { vadOptions = opts; return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() }; }}
        fetchImpl={fetchImpl} />,
    );
    await waitFor(() => expect(vadOptions).toBeDefined());
    await waitFor(() => expect(screen.getByText("Add the ones first")).toBeTruthy());
    expect(document.querySelector("[data-point-ring]")).toBeNull();
    fireEvent.click(screen.getByTestId("voice-menu-button"));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));
    await act(async () => { vadOptions!.onUtterance(new Float32Array(3200)); });

    await waitFor(() => expect(document.querySelector("[data-canvas-element='sum'] [data-point-ring]")).not.toBeNull(), { timeout: 4000 });
    expect(document.querySelector("[data-canvas-element='rule'] [data-point-ring]")).toBeNull();
    await waitFor(() => expect(document.querySelector("[data-canvas-element='rule'] [data-point-ring]")).not.toBeNull(), { timeout: 4000 });
    expect(pointed).toEqual([{ ids: ["sum"], why: "landed" }, { ids: ["rule"], why: "point" }]);
  });

  async function runFastReplyTurn(builderFails = false, builderHeld?: Promise<void>, builderEvents?: Array<{ event: string; data: unknown }>) {
    vi.stubGlobal("AudioContext", makeFakeAudioContext());
    let vadOptions: StartLocalMicVadOptions | undefined;
    const spokenTexts: string[] = [];
    const turnBodies: Array<Record<string, unknown>> = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/v1/audio/transcriptions")) return new Response(JSON.stringify({ text: "What is a register?" }), { status: 200 });
      if (url.startsWith("/api/workspace/canvas")) return new Response(JSON.stringify({ canvas: { grid: { columns: 2, rows: 2 }, elements: [] } }), { status: 200 });
      if (url === "/api/conversation/stream") {
        const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
        turnBodies.push(body);
        if (body.role !== "talker" && builderHeld) await builderHeld;
        if (body.role !== "talker" && builderFails) return new Response(JSON.stringify({ error: "Claude Code is not signed in." }), { status: 502 });
        const events = body.role === "talker"
          ? [{ event: "text", data: { text: "A register is a tiny fast slot." } }, { event: "brief", data: { brief: "Draw the processor." } }, { event: "done", data: { sessionId: "talker-1" } }]
          : builderEvents ?? [{ event: "text", data: { text: "Here it is." } }, { event: "done", data: { sessionId: "builder-1" } }];
        return new Response(sseStream(events, init?.signal), { status: 200, headers: { "Content-Type": "text/event-stream" } });
      }
      if (url.endsWith("/v1/audio/speech")) {
        spokenTexts.push((JSON.parse(String(init?.body)) as { input: string }).input);
        return new Response(new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(4800)); c.close(); } }),
          { status: 200, headers: { "Content-Type": "audio/pcm", "X-Sample-Rate": "24000" } });
      }
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;

    render(
      <VoiceMode
        providerId="claude-code"
        model="sonnet"
        voice="eponine"
        origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }}
        activeWorkstation={{ id: "ws-1", name: "Computing", filePath: "/tmp/c.pdf", format: "pdf", fingerprint: "a".repeat(64), pageCount: 3, currentPage: 1, active: true, createdAt: "2026-11-18T00:00:00Z", lastOpenedAt: "2026-11-18T00:00:00Z" }}
        onClose={vi.fn()}
        openMic={async () => makeFakeStream()}
        startVad={async (opts) => {
          vadOptions = opts;
          return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() };
        }}
        fetchImpl={fetchImpl}
      />,
    );
    await waitFor(() => expect(vadOptions).toBeDefined());
    fireEvent.click(screen.getByTestId("voice-menu-button"));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));
    await act(async () => {
      vadOptions!.onUtterance(new Float32Array(3200));
    });
    await waitFor(() => expect(turnBodies).toHaveLength(2));
    return { spokenTexts, turnBodies };
  }

  it("with fast replies on, a talker on the small model answers first and the chosen model builds from its brief", async () => {
    window.localStorage.setItem("synapse-local-voice-screen", JSON.stringify({ fastReplies: true }));
    window.localStorage.setItem("synapse-local-talker-session:ws-1:claude-code", "talker-0");
    const { spokenTexts, turnBodies } = await runFastReplyTurn();
    expect(turnBodies[0]).toMatchObject({ role: "talker", model: "haiku", prompt: "What is a register?", sessionId: "talker-0" });
    expect(turnBodies[1].role).toBeUndefined();
    expect(turnBodies[1].model).toBe("sonnet");
    expect(String(turnBodies[1].prompt)).toContain("[Its brief for you: Draw the processor.]");
    expect(String(turnBodies[1].prompt)).toContain('already answered aloud: "A register is a tiny fast slot."');
    await waitFor(() => expect(spokenTexts.join(" ")).toContain("Here it is."));
    expect(spokenTexts.join(" ").indexOf("A register")).toBeLessThan(spokenTexts.join(" ").indexOf("Here it is."));
    expect(window.localStorage.getItem("synapse-local-talker-session:ws-1:claude-code")).toBe("talker-1");
    window.localStorage.clear();
  });

  it("keeps saying the screen is being built while the curtain is up over an empty board, which shows no curtain (review)", async () => {
    window.localStorage.setItem("synapse-local-voice-screen", JSON.stringify({ fastReplies: true }));
    await runFastReplyTurn(false, undefined, [
      { event: "tool", data: { type: "preview_canvas", canvas: { grid: { columns: 1, rows: 1 }, elements: [] } } },
      { event: "hang", data: {} },
    ]);
    const pill = () => document.querySelector<HTMLElement>("[data-testid=voice-activity][data-building]");
    await waitFor(() => expect(pill()?.textContent).toContain("Putting it on screen"));
    await new Promise((resolve) => setTimeout(resolve, CURTAIN_DELAY_MS + 200));
    expect(pill()?.textContent).toContain("Putting it on screen");
    window.localStorage.clear();
  });

  it("shows that the screen is being built while the chosen model works after the talker answered, and clears it after", async () => {
    window.localStorage.setItem("synapse-local-voice-screen", JSON.stringify({ fastReplies: true }));
    let release!: () => void;
    const { spokenTexts } = await runFastReplyTurn(false, new Promise<void>((resolve) => { release = resolve; }));
    const pill = () => document.querySelector<HTMLElement>("[data-testid=voice-activity][data-building]");
    await waitFor(() => expect(pill()?.textContent).toContain("Putting it on screen"));
    expect(pill()!.getAttribute("aria-live")).toBe("polite");
    release();
    await waitFor(() => expect(spokenTexts.join(" ")).toContain("Here it is."));
    await waitFor(() => expect(pill()).toBeNull());
    window.localStorage.clear();
  });

  it("when the builder fails after the talker answered, says the screen part failed instead of showing an error", async () => {
    window.localStorage.setItem("synapse-local-voice-screen", JSON.stringify({ fastReplies: true }));
    const errorLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const { spokenTexts } = await runFastReplyTurn(true);
    await waitFor(() => expect(spokenTexts.join(" ")).toContain("couldn't put that on the screen"));
    expect(spokenTexts.join(" ")).toContain("A register is a tiny fast slot.");
    expect(screen.queryByText(/not signed in/)).toBeNull();
    expect(errorLog).toHaveBeenCalledWith("[voice-mode] builder failed after the talker answered", expect.objectContaining({ model: "sonnet" }));
    window.localStorage.clear();
  });

  it("loads the saved canvas, applies set_canvas from the model, and hosts its options in the navigation slot", async () => {
    vi.stubGlobal("AudioContext", makeFakeAudioContext());
    let vadOptions: StartLocalMicVadOptions | undefined;
    const saved = {
      grid: { columns: 2, rows: 1 },
      elements: [{ id: "formula", kind: "equation", title: "Formula", content: "x=1", cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 } }],
    };
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === "/api/workspace/canvas?session=ws-1") return new Response(JSON.stringify({ canvas: saved }), { status: 200 });
      if (url.endsWith("/v1/audio/transcriptions")) return new Response(JSON.stringify({ text: "Add the roots" }), { status: 200 });
      if (url === "/api/conversation/stream") {
        return new Response(
          sseStream([
            {
              event: "tool",
              data: {
                type: "set_canvas",
                scrollToId: "roots",
                canvas: { ...saved, elements: [...saved.elements, { id: "roots", kind: "text", title: "Roots", content: "x = 2 or 3", cell: { column: 2, row: 1, columnSpan: 1, rowSpan: 1 } }] },
              },
            },
            { event: "text", data: { text: "Added the roots." } },
            { event: "done", data: { sessionId: "s-canvas" } },
          ]),
          { status: 200, headers: { "Content-Type": "text/event-stream" } },
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.scrollTo = vi.fn();
    // The model's new box sits below the board's view, so the board has to scroll to it.
    const offsetTop = vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockReturnValue(900);
    const slot = document.createElement("div");
    document.body.appendChild(slot);

    render(
      <VoiceMode
        providerId="claude-code"
        model="haiku"
        voice="eponine"
        origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }}
        workspaceSessionKey="ws-1"
        controlsInNavigation
        navigationSlot={slot}
        onOpenNavigation={vi.fn()}
        onClose={vi.fn()}
        openMic={async () => makeFakeStream()}
        startVad={async (opts) => {
          vadOptions = opts;
          return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() };
        }}
        fetchImpl={fetchImpl}
      />,
    );

    await waitFor(() => expect(document.querySelector('[data-canvas-element="formula"]')).not.toBeNull());
    // Boxes on screen with no document page and no teaching text yet: the mascot stays the small head in its corner,
    // not the full character over the boxes and the reply.
    expect(screen.getByTestId("voice-mascot").getAttribute("data-compact")).toBe("true");
    // No header: the model label and the voice options live in the navigation rail's slot.
    expect(screen.queryByTestId("voice-menu-button")).toBeNull();
    expect(screen.queryByRole("button", { name: "Close voice mode" })).toBeNull();
    expect(slot.textContent).toContain("claude-code · haiku");
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));

    await waitFor(() => expect(vadOptions).toBeDefined());
    await act(async () => {
      vadOptions!.onUtterance(new Float32Array(3200));
    });
    await waitFor(() => expect(document.querySelector('[data-canvas-element="roots"]')).not.toBeNull());
    expect(screen.getByText("x = 2 or 3")).toBeTruthy();
    expect(Element.prototype.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 900 }));
    offsetTop.mockRestore();
    slot.remove();
  });

  it("builds out of sight: a call being written raises a curtain over the kept board, never half-built boxes; an emptied board waits for the turn end", async () => {
    vi.stubGlobal("AudioContext", makeFakeAudioContext());
    let vadOptions: StartLocalMicVadOptions | undefined;
    const box = (id: string, content: string, column: number) => ({ id, kind: "text", title: "", content, cell: { column, row: 1, columnSpan: 1, rowSpan: 1 } });
    const canvasOf = (...elements: unknown[]) => ({ grid: { columns: 2, rows: 1 }, elements });
    const encoder = new TextEncoder();
    let push!: (event: string, data: unknown) => void;
    let end!: () => void;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/workspace/canvas")) return new Response(JSON.stringify({ canvas: canvasOf() }), { status: 200 });
      if (url.endsWith("/v1/audio/transcriptions")) return new Response(JSON.stringify({ text: "Show the heart" }), { status: 200 });
      if (url === "/api/conversation/stream") {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            push = (event, data) => controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
            end = () => controller.close();
          },
        });
        return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.scrollTo = vi.fn();
    render(
      <VoiceMode providerId="claude-code" model="haiku" voice="eponine" origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }} workspaceSessionKey="ws-preview" onClose={vi.fn()}
        openMic={async () => makeFakeStream()}
        startVad={async (opts) => { vadOptions = opts; return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() }; }}
        fetchImpl={fetchImpl} />,
    );
    fireEvent.click(screen.getByTestId("voice-menu-button"));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));
    await waitFor(() => expect(vadOptions).toBeDefined());
    await act(async () => {
      vadOptions!.onUtterance(new Float32Array(3200));
    });
    await waitFor(() => expect(push).toBeDefined());
    const shown = (id: string) => document.querySelector(`[data-canvas-element="${id}"]`);

    const curtain = () => document.querySelector("[data-board-curtain]");

    // The first board just lands; a call's half-built boxes are never drawn.
    await act(async () => push("tool", { type: "set_canvas", canvas: canvasOf(box("pump", "Pumps blood", 1)) }));
    await waitFor(() => expect(shown("pump")).not.toBeNull());
    await act(async () => push("tool", { type: "preview_canvas", canvas: canvasOf(box("pump", "Pumps blood", 1), box("draft", "Draft box", 2)) }));
    expect(shown("draft")).toBeNull();
    // A call still being written raises the curtain with the big mascot over the board, which keeps its boxes.
    await waitFor(() => expect(curtain()).not.toBeNull());
    expect(curtain()!.querySelector("[data-testid='voice-mascot']")?.getAttribute("data-compact")).toBe("false");
    expect(document.querySelectorAll("[data-testid='voice-mascot']")).toHaveLength(1);
    expect(shown("pump")).not.toBeNull();

    // A refused call (no canvas) lowers the curtain on the board as it was, once no retry comes within the linger.
    await act(async () => push("tool", { type: "preview_canvas", canvas: null }));
    expect(curtain()).not.toBeNull();
    await waitFor(() => expect(curtain()).toBeNull(), { timeout: CURTAIN_RETRY_LINGER_MS + 1_000 });
    expect(shown("draft")).toBeNull();

    // A kept call of plain boxes cuts in as soon as it lands.
    await act(async () => push("tool", { type: "preview_canvas", canvas: canvasOf(box("pump", "Pumps blood, kept", 1)) }));
    await waitFor(() => expect(curtain()).not.toBeNull());
    await act(async () => push("tool", { type: "set_canvas", canvas: canvasOf(box("pump", "Pumps blood, kept", 1)) }));
    await waitFor(() => expect(curtain()).toBeNull());
    expect(screen.getByText("Pumps blood, kept")).toBeTruthy();

    // A board emptied mid-turn keeps its last boxes until the turn ends.
    await act(async () => push("tool", { type: "set_canvas", canvas: canvasOf({ ...box("pump", "Pumps blood, kept", 1), hidden: true }) }));
    expect(shown("pump")).not.toBeNull();
    await act(async () => {
      push("text", { text: "Here." });
      push("done", { sessionId: "s-preview" });
      end();
    });
    await waitFor(() => expect(shown("pump")).toBeNull());
    expect(curtain()).toBeNull();
  });

  it("leaves no curtain up when the reply ends in the middle of a call held for the voice (review)", async () => {
    // Audio time runs with the clock, so the call's start preview waits for the voice to say the words before it.
    const startedAt = performance.now();
    vi.stubGlobal("AudioContext", class extends makeFakeAudioContext() {
      constructor() {
        super();
        Object.defineProperty(this, "currentTime", { get: () => (performance.now() - startedAt) / 1000 });
      }
    });
    vi.spyOn(console, "info").mockImplementation(() => {});
    let vadOptions: StartLocalMicVadOptions | undefined;
    // The curtain only covers a board with boxes on it.
    const pump = { id: "pump", kind: "text", title: "", content: "Pumps blood", cell: { column: 0, row: 1, columnSpan: 1, rowSpan: 1 } };
    const draft = { id: "draft", kind: "text", title: "", content: "Draft box", cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 } };
    const encoder = new TextEncoder();
    let push!: (event: string, data: unknown) => void;
    let end!: () => void;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith("/api/workspace/canvas")) return new Response(JSON.stringify({ canvas: { grid: { columns: 2, rows: 1 }, elements: [pump] } }), { status: 200 });
      if (url.endsWith("/v1/audio/transcriptions")) return new Response(JSON.stringify({ text: "Show the heart" }), { status: 200 });
      if (url === "/api/conversation/stream") {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            push = (event, data) => controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
            end = () => controller.close();
          },
        });
        return new Response(body, { status: 200, headers: { "Content-Type": "text/event-stream" } });
      }
      if (url.endsWith("/v1/audio/speech")) {
        return new Response(new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(24000)); c.close(); } }),
          { status: 200, headers: { "Content-Type": "audio/pcm", "X-Sample-Rate": "24000" } });
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as unknown as typeof fetch;
    Element.prototype.scrollIntoView = vi.fn();
    Element.prototype.scrollTo = vi.fn();
    render(
      <VoiceMode providerId="claude-code" model="haiku" voice="eponine" origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }} workspaceSessionKey="ws-cut-call" onClose={vi.fn()}
        openMic={async () => makeFakeStream()}
        startVad={async (opts) => { vadOptions = opts; return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() }; }}
        fetchImpl={fetchImpl} />,
    );
    fireEvent.click(screen.getByTestId("voice-menu-button"));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));
    await waitFor(() => expect(vadOptions).toBeDefined());
    await act(async () => { vadOptions!.onUtterance(new Float32Array(3200)); });
    await waitFor(() => expect(push).toBeDefined());
    await waitFor(() => expect(document.querySelector('[data-canvas-element="pump"]')).not.toBeNull());
    // Words first, then a call that starts and never finishes: its start preview waits for the voice to say them.
    await act(async () => {
      push("text", { text: "The heart has four rooms, and each one has its own job to do. " });
      push("tool", { type: "preview_canvas", canvas: { grid: { columns: 2, rows: 1 }, elements: [pump, draft] } });
      push("done", { sessionId: "s-cut" });
      end();
    });
    await waitFor(() => expect(console.info).toHaveBeenCalledWith("[voice-mode] first audio", expect.anything()));
    await waitFor(() => expect(screen.queryByText(/Listening/i)).not.toBeNull(), { timeout: 6_000 });
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, CURTAIN_DELAY_MS + 200)); });
    expect(document.querySelector("[data-board-curtain]")).toBeNull();
  });

  it("keeps working with an empty canvas when the saved canvas cannot be loaded", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => new Response("nope", { status: 500 })) as unknown as typeof fetch;
    render(
      <VoiceMode providerId="claude-code" model="haiku" voice="eponine" origin="http://localhost:3000"
        helperProbe={{ status: "unreachable" }} workspaceSessionKey="ws-9" onClose={vi.fn()}
        openMic={async () => makeFakeStream()} startVad={async () => ({ start: vi.fn(), pause: vi.fn(), destroy: vi.fn() })} fetchImpl={fetchImpl} />,
    );
    await waitFor(() => expect(warn).toHaveBeenCalledWith("[WorkspaceCanvas] could not load the saved canvas", expect.anything()));
    expect(document.querySelector("[data-canvas-board]")).toBeNull();
    expect(screen.getByTestId("voice-menu-button")).toBeTruthy();
    warn.mockRestore();
  });

  describe("turns that end the session or keep teaching (decisions 47, 48)", () => {
    afterEach(() => vi.useRealTimers());

    /** Voice mode with hands-free on; each turn's stream answers with `reply(prompt)`'s events. */
    async function startVoice(reply: (prompt: string) => Array<{ event: string; data: unknown }>, onClose = vi.fn(), speechHangs = false, activeWorkstation?: WorkstationRecord) {
      vi.stubGlobal("AudioContext", makeFakeAudioContext());
      vi.spyOn(console, "info").mockImplementation(() => {});
      vi.spyOn(console, "warn").mockImplementation(() => {});
      let vadOptions: StartLocalMicVadOptions | undefined;
      const prompts: string[] = [];
      const bodies: Array<Record<string, unknown>> = [];
      const acks: unknown[] = [];
      const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/workspace/scene") {
          acks.push(JSON.parse(String(init?.body)));
          return new Response(null, { status: 204 });
        }
        if (url.startsWith("/api/workspace/canvas")) return new Response(JSON.stringify({ canvas: { grid: { columns: 2, rows: 1 }, elements: [] } }), { status: 200 });
        if (url.endsWith("/v1/audio/transcriptions")) return new Response(JSON.stringify({ text: "Teach me the deck" }), { status: 200 });
        if (speechHangs && url.endsWith("/v1/audio/speech")) {
          // The voice is still saying the words, so nothing held for them has run yet.
          return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true }));
        }
        if (url === "/api/conversation/stream") {
          const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
          const prompt = String(body.prompt);
          prompts.push(prompt);
          bodies.push(body);
          return new Response(sseStream(reply(prompt), init?.signal), { status: 200, headers: { "Content-Type": "text/event-stream" } });
        }
        throw new Error(`Unexpected URL: ${url}`);
      }) as unknown as typeof fetch;
      render(
        <VoiceMode providerId="claude-code" model="haiku" voice="eponine" origin="http://localhost:3000"
          helperProbe={{ status: "ready", version: 1, stt: true }} workspaceSessionKey="ws-keep" onClose={onClose}
          openMic={async () => makeFakeStream()}
          startVad={async (opts) => { vadOptions = opts; return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() }; }}
          fetchImpl={fetchImpl} activeWorkstation={activeWorkstation} />,
      );
      fireEvent.click(screen.getByTestId("voice-menu-button"));
      fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));
      await waitFor(() => expect(vadOptions).toBeDefined());
      const speak = () => act(async () => { vadOptions!.onUtterance(new Float32Array(3200)); });
      return { prompts, bodies, acks, speak, onClose };
    }
    const said = (text: string) => ({ event: "text", data: { text } });
    const done = { event: "done", data: { sessionId: "s-keep" } };
    const tool = (type: string) => ({ event: "tool", data: { type } });
    const KEPT = KEEP_TEACHING_PROMPT;

    it("closes voice mode once the turn that called end_session is over, not before", async () => {
      const { speak, onClose } = await startVoice(() => [tool("end_session"), said("Goodbye, see you soon."), done]);
      expect(onClose).not.toHaveBeenCalled();
      await speak();
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    });

    it("does not say a second goodbye written after end_session when one was said before it (Sonnet eval-deck8)", async () => {
      const { speak, onClose } = await startVoice(() => [
        said("Goodbye for now, well done today."), tool("end_session"), said(" Goodbye, and see you next time!"), done,
      ]);
      await speak();
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      expect(console.info).toHaveBeenCalledWith("[voice-mode] end_session: dropped words after the goodbye", expect.anything());
      expect(screen.queryByText(/see you next time/)).toBeNull();
    });

    it("still says the goodbye written after end_session when nothing was said before it", async () => {
      const { speak, onClose } = await startVoice(() => [tool("end_session"), said("Goodbye, see you soon."), done]);
      vi.mocked(console.info).mockClear();
      await speak();
      await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
      expect(console.info).not.toHaveBeenCalledWith("[voice-mode] end_session: dropped words after the goodbye", expect.anything());
    });

    it("chains the next lesson turns inside the turn, and stops after the limit of turns in a row (phase 8 decision 12)", async () => {
      const { prompts, speak } = await startVoice(() => [said("Here is the next slide."), tool("keep_teaching"), done]);
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(MAX_KEPT_GOING_TURNS + 1), { timeout: 10_000 });
      expect(prompts[0]).toContain("Teach me the deck");
      expect(prompts.slice(1)).toEqual(Array(MAX_KEPT_GOING_TURNS).fill(KEPT));
      await waitFor(() => expect(console.info).toHaveBeenCalledWith("[voice-mode] keep_teaching: waiting for the learner after the limit", expect.anything()));
      await new Promise((resolve) => setTimeout(resolve, KEEP_TEACHING_PAUSE_MS * 3));
      expect(prompts).toHaveLength(MAX_KEPT_GOING_TURNS + 1);
      // The learner speaking starts the count again.
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(2 * MAX_KEPT_GOING_TURNS + 2), { timeout: 10_000 });
      expect(prompts[MAX_KEPT_GOING_TURNS + 1]).toContain("Teach me the deck");
      expect(prompts.at(-1)).toBe(KEPT);
    });

    it("asks for the next lesson turn while the voice is still saying the last one, without the page's view (phase 8 decision 12)", async () => {
      const { prompts, bodies, speak } = await startVoice(() => prompts.length === 1
        ? [said("Here is the next slide."), tool("keep_teaching"), done]
        : [said("Which runs faster?"), done], undefined, true, deck);
      await speak();
      // The speech never ends here, so only a chained request can be the second one.
      await waitFor(() => expect(prompts).toHaveLength(2));
      expect(prompts[1]).toContain(KEPT);
      expect(bodies[0].workspaceView).toBeDefined();
      expect(bodies[1].workspaceView).toBeUndefined();
      expect(bodies[1]).toMatchObject({ workspaceTools: true, workspaceSessionKey: "ws-keep" });
      expect(console.info).toHaveBeenCalledWith("[voice-mode] keep_teaching: next lesson turn", expect.objectContaining({ chained: true }));
    });

    it("goes on after a reply that keep_teaching ended at the part cap, without saying the recap written after it (r4 eval)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(() => prompts.length === 1
        ? [said("That is slide six."), { event: "tool", data: { type: "keep_teaching", endsReply: true } },
          said(" So far we covered slides one to six. Say the word and I'll pick up at slide seven."), done]
        : [said("Slide seven."), done]);
      await speak();
      await waitFor(async () => {
        await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS); });
        expect(prompts).toHaveLength(2);
      });
      expect(prompts[1]).toBe(KEPT);
      expect(console.info).toHaveBeenCalledWith("[voice-mode] keep_teaching ended the reply: dropped words after it", expect.anything());
      expect(screen.queryByText(/So far we covered/)).toBeNull();
    });

    it("still goes on when a refused put_elements streams board previews after keep_teaching ended the reply (review)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(() => prompts.length === 1
        ? [said("That is slide six."), { event: "tool", data: { type: "keep_teaching", endsReply: true } },
          { event: "tool", data: { type: "preview_canvas", canvas: null } }, done]
        : [said("Slide seven."), done]);
      await speak();
      await waitFor(async () => {
        await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS); });
        expect(prompts).toHaveLength(2);
      });
      expect(prompts[1]).toBe(KEPT);
      expect(console.info).toHaveBeenCalledWith("[voice-mode] keep_teaching ended the reply: dropped a tool event after it", { type: "preview_canvas" });
    });

    it("tells the waiting keep_teaching call once the voice has said the words before it (decision 48)", async () => {
      const { prompts, acks, speak } = await startVoice(() => [
        said("Here is the first slide."), { event: "tool", data: { type: "keep_teaching", requestId: "wait-1" } },
        said("And here is the second."), done,
      ]);
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(1));
      await waitFor(() => expect(acks).toEqual([{ requestId: "wait-1", scene: { status: "voice_caught_up" } }]), { timeout: 4000 });
      expect(console.info).toHaveBeenCalledWith("[voice-mode] keep_teaching: the voice caught up", expect.objectContaining({ at: "Here is the first slide.".length }));
    });

    it("tells a waiting keep_teaching the turn was interrupted, not that the voice caught up, when the learner speaks (review)", async () => {
      const { prompts, acks, speak } = await startVoice(() => prompts.length === 1
        ? [said("Here is the first slide, and it has a long sentence to say."), { event: "tool", data: { type: "keep_teaching", requestId: "wait-1" } }, { event: "hang", data: {} }]
        : [said("Sure."), done], undefined, true);
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(1));
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(acks).toEqual([]);
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(2));
      await waitFor(() => expect(acks).toContainEqual({ requestId: "wait-1", scene: { status: "interrupted" } }));
      expect(acks).not.toContainEqual({ requestId: "wait-1", scene: { status: "voice_caught_up" } });
    });

    it("does not go on by itself when the reply went on after a waiting keep_teaching and ended without another (review)", async () => {
      // A waited call is mid-reply; only a reply that ends at keep_teaching goes on. After slide 53 Haiku closed the
      // lesson, and the browser still started a turn that said there was nothing left to teach.
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(() => [
        said("Slide fifty-two."), { event: "tool", data: { type: "keep_teaching", requestId: "wait-1" } },
        { event: "tool", data: { type: "show_page", page: 53, workstationId: null } },
        said("And that was the last slide of the deck."), done,
      ]);
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(1));
      await waitFor(() => expect(screen.getAllByText("Listening, just talk").length).toBeGreaterThan(0));
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 3); });
      expect(prompts).toHaveLength(1);
    });

    it("goes on by itself when the reply ends with a teaser after a waiting keep_teaching (gpt-6-luna, l1 eval)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(() => [
        said("A compiler is a translator."), { event: "tool", data: { type: "keep_teaching", requestId: "wait-1" } },
        said("Next: the deck explains what languages compilers translate between."), done,
      ]);
      await speak();
      await waitFor(() => expect(prompts.length).toBeGreaterThanOrEqual(2));
      expect(prompts[1]).toBe(KEPT);
    });

    it("tells a closing question from a teaser, quotes and brackets included", () => {
      expect(askedTheLearner("Which one runs faster?")).toBe(true);
      expect(askedTheLearner("Ask yourself: \"which one runs faster?\"  ")).toBe(true);
      expect(askedTheLearner("(Can you see why?)")).toBe(true);
      expect(askedTheLearner("Next: why the target is faster.")).toBe(false);
      expect(askedTheLearner("Why? Because the target is machine code.")).toBe(false);
      expect(askedTheLearner("")).toBe(false);
    });

    it("tells a reply that ends on a promise to go on from one that ends the talk (gpt-6-luna, l7 eval)", () => {
      expect(promisedToGoOn("This deck introduces compilers. I'll start at the beginning.")).toBe(true);
      expect(promisedToGoOn("Good question. Let’s look at the first slide.")).toBe(true);
      expect(promisedToGoOn("Now we'll walk through the parser.")).toBe(true);
      expect(promisedToGoOn("Let me know if you have questions.")).toBe(false);
      expect(promisedToGoOn("I'll be happy to help with anything else.")).toBe(false);
      expect(promisedToGoOn("Shall we start with the first slide?")).toBe(false);
      expect(promisedToGoOn("I'll start at the beginning. A compiler is a translator.")).toBe(false);
      expect(promisedToGoOn("")).toBe(false);
    });

    describe("nextLessonStep (phase 8 decision 13)", () => {
      const reply = (facts: Partial<LessonReplyFacts>): LessonReplyFacts => ({
        keptGoing: true, taught: true, keepGoing: false, endRequested: false, replyEnded: false, text: "The parser reads tokens.",
        textAfterKeepTeaching: "", lessonOpen: true, deckDone: false, stalledTurns: 0, keptGoingTurns: 0, limit: 12, ...facts,
      });
      it("goes on after a reply that ended at keep_teaching", () => {
        expect(nextLessonStep(reply({ keepGoing: true, taught: false, keptGoing: false }))).toEqual({ next: "go-on", stalled: false, endedOnStatement: false });
      });
      it("waits for the learner when the words after keep_teaching ask them something", () => {
        expect(nextLessonStep(reply({ keepGoing: true, textAfterKeepTeaching: "Which runs faster?" }))).toEqual({ next: "wait-for-answer" });
      });
      it("goes on after a lesson reply that taught and ended on a statement", () => {
        expect(nextLessonStep(reply({}))).toEqual({ next: "go-on", stalled: false, endedOnStatement: true });
      });
      it("stops on a question, on the deck's last page, after end_session, and on an empty reply", () => {
        expect(nextLessonStep(reply({ text: "Which runs faster?" }))).toEqual({ next: "none" });
        expect(nextLessonStep(reply({ deckDone: true }))).toEqual({ next: "none" });
        expect(nextLessonStep(reply({ endRequested: true }))).toEqual({ next: "none" });
        expect(nextLessonStep(reply({ text: "  " }))).toEqual({ next: "none" });
      });
      it("tells a talk-only lesson reply to move on once, then stops", () => {
        expect(nextLessonStep(reply({ taught: false }))).toEqual({ next: "go-on", stalled: true, endedOnStatement: false });
        expect(nextLessonStep(reply({ taught: false, stalledTurns: 1 }))).toEqual({ next: "none" });
      });
      it("waits when the reply hands the lead to the learner, after keep_teaching or not (owner's screencast, 2026-12-12)", () => {
        const handOver = "Credit is the right side. Take your time with this. Tell me when you want the next step.";
        expect(nextLessonStep(reply({ text: handOver }))).toEqual({ next: "none" });
        expect(nextLessonStep(reply({ keepGoing: true, text: handOver, textAfterKeepTeaching: "Tell me when you want the next part." }))).toEqual({ next: "wait-for-answer" });
      });
      it("hears a hand-over in the last two sentences only, not a passing 'when you're ready' earlier on", () => {
        for (const said of ["Let me know when you want to continue.", "I'll wait for you to say continue.", "Whenever you're ready, we'll do the next section.", "Say next when you want the next one…", "Take your time. That is section one done."]) {
          expect(handedOverToTheLearner(said)).toBe(true);
        }
        for (const said of ["When you're ready to pay, the till adds a debit. Then the cash account grows. The parser reads tokens.", "The tell-tale sign is a debit on the left.", "Next we look at credits.", ""]) {
          expect(handedOverToTheLearner(said)).toBe(false);
        }
      });
      it("holds at the limit of turns in a row", () => {
        expect(nextLessonStep(reply({ keepGoing: true, keptGoingTurns: 12 }))).toEqual({ next: "limit" });
      });
    });

    const deck: WorkstationRecord = { id: "ws-1", name: "Computing", filePath: "/tmp/c.pdf", format: "pdf", fingerprint: "a".repeat(64), pageCount: 3,
      currentPage: 1, active: true, createdAt: "2026-11-18T00:00:00Z", lastOpenedAt: "2026-11-18T00:00:00Z" };
    const boxOnBoard = { event: "tool", data: { type: "set_canvas", canvas: { grid: { columns: 2, rows: 1 }, elements: [] } } };

    /** The learner's turn waits on keep_teaching; every lesson turn after it answers with `keptReply`. */
    const lessonThen = (keptReply: Array<{ event: string; data: unknown }>) => (prompt: string) => prompt === KEPT
      ? keptReply
      : [said("A compiler is a translator."), { event: "tool", data: { type: "keep_teaching", requestId: "wait-1" } }, done];

    it("goes on when a lesson turn ends on a statement without keep_teaching (gpt-6-luna, l2 eval)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(lessonThen([boxOnBoard, said("The deck continues with the next slide."), done]));
      await speak();
      await waitFor(() => expect(prompts.length).toBeGreaterThanOrEqual(3), { timeout: 5_000 });
      expect(prompts.slice(1, 3)).toEqual([KEPT, KEPT]);
      expect(console.info).toHaveBeenCalledWith("[voice-mode] keep_teaching: a lesson turn ended without keep_teaching, so the lesson goes on", expect.anything());
    });

    it("goes on when a lesson turn only plays a box's next scene and ends without keep_teaching (haiku, r6 eval)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(lessonThen([{ event: "tool", data: { type: "control_element", id: "pipeline", command: { name: "scene", args: 2 } } },
        said("The parser checks the tokens against the grammar."), done]));
      await speak();
      await waitFor(() => expect(prompts.length).toBeGreaterThanOrEqual(3), { timeout: 5_000 });
    });

    it("stops when a lesson turn only talks and ends without keep_teaching, so a closing turn never loops", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(lessonThen([said("There is nothing left to teach in this deck."), done]));
      await speak();
      await waitFor(async () => {
        await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS); });
        expect(prompts).toHaveLength(2);
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 3); });
      expect(prompts).toHaveLength(2);
    });

    it("tells a talk-only lesson turn mid-deck to move on once, then waits for the learner (gpt-6-luna, l6 eval)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(
        (prompt) => prompt === KEPT || prompt === STALLED_LESSON_PROMPT
          ? [said("The compiler's target language is machine language."), done]
          : [said("A compiler is a translator."), { event: "tool", data: { type: "keep_teaching", requestId: "wait-1" } }, done],
        vi.fn(), false, deck);
      await speak();
      await waitFor(async () => {
        await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS); });
        expect(prompts).toHaveLength(3);
      }, { timeout: 5_000 });
      expect(prompts.slice(1)).toEqual([KEPT, STALLED_LESSON_PROMPT]);
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 3); });
      expect(prompts).toHaveLength(3);
    });

    it("starts the lesson once when the learner's turn only promised to start it (gpt-6-luna, l7 eval)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice((prompt) => prompt === STALLED_LESSON_PROMPT
        ? [said("Still nothing new to show."), done]
        : [said("This deck introduces compilers. I'll start at the beginning."), done], vi.fn(), false, deck);
      await speak();
      await waitFor(async () => {
        await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS); });
        expect(prompts).toHaveLength(2);
      }, { timeout: 5_000 });
      expect(prompts[1]).toBe(STALLED_LESSON_PROMPT);
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 3); });
      expect(prompts).toHaveLength(2);
    });

    it("waits for the learner when a lesson turn ends on a question without keep_teaching", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(lessonThen([said("Which runs faster, the source or the target?"), done]));
      await speak();
      await waitFor(async () => {
        await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS); });
        expect(prompts).toHaveLength(2);
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 3); });
      expect(prompts).toHaveLength(2);
    });

    it("goes on when the learner's turn teaches the open deck and ends without keep_teaching (gpt-6-luna, l3 eval)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice((prompt) => prompt === KEPT
        ? [said("Which runs faster, the source or the target?"), done]
        : [said("A compiler is a translator."), boxOnBoard, said("Next, we'll see what the deck says about compilers."), done], vi.fn(), false, deck);
      await speak();
      await waitFor(async () => {
        await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS); });
        expect(prompts).toHaveLength(2);
      }, { timeout: 5_000 });
      expect(prompts[1]).toBe(KEPT);
    });

    it("does not start a lesson after a chat reply, or after a board change with no document open", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const chat = await startVoice(() => [said("Hello, good to hear you."), done], vi.fn(), false, deck);
      await chat.speak();
      await waitFor(() => expect(chat.prompts).toHaveLength(1));
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 3); });
      expect(chat.prompts).toHaveLength(1);
      cleanup();
      const noDeck = await startVoice(() => [said("Here is a picture of it."), boxOnBoard, said("That is the whole idea."), done]);
      await noDeck.speak();
      await waitFor(() => expect(noDeck.prompts).toHaveLength(1));
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 3); });
      expect(noDeck.prompts).toHaveLength(1);
    });

    it("stops when a lesson turn ends on a statement on the deck's last page", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(lessonThen([{ event: "tool", data: { type: "show_page", page: 3 } },
        said("That was the last slide of the deck."), done]), vi.fn(), false, deck);
      await speak();
      await waitFor(async () => {
        await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS); });
        expect(prompts).toHaveLength(2);
      });
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 3); });
      expect(prompts).toHaveLength(2);
    });

    it("waits for the learner when the reply ends on a question after a waiting keep_teaching", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(() => [
        said("A compiler is a translator."), { event: "tool", data: { type: "keep_teaching", requestId: "wait-1" } },
        said("Which do you think runs faster, the source or the target?"), done,
      ]);
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(1));
      await waitFor(() => expect(console.info).toHaveBeenCalledWith("[voice-mode] keep_teaching: the reply ended on a question, so the lesson waits for the learner", expect.anything()));
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 3); });
      expect(prompts).toHaveLength(1);
    });

    it("still goes on by itself when the reply ends at a waiting keep_teaching", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      const { prompts, speak } = await startVoice(() => [said("Slide one."), { event: "tool", data: { type: "keep_teaching", requestId: "wait-1" } }, done]);
      await speak();
      await waitFor(() => expect(prompts.length).toBeGreaterThanOrEqual(2));
      expect(prompts[1]).toBe(KEPT);
    });

    it("stops the chained lesson when the learner speaks while the voice is still talking (phase 8 decision 12)", async () => {
      const { prompts, speak } = await startVoice((prompt) => prompt === KEPT
        ? [{ event: "hang", data: {} }]
        : prompts.length === 1 ? [said("Here is the next slide."), tool("keep_teaching"), done] : [said("Sure."), done], undefined, true);
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(2));
      expect(prompts[1]).toBe(KEPT);
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(3));
      expect(prompts[2]).toContain("Teach me the deck");
      await new Promise((resolve) => setTimeout(resolve, KEEP_TEACHING_PAUSE_MS * 3));
      expect(prompts).toHaveLength(3);
    });

    it("lets the learner take the turn while the next lesson turn is still thinking, so the pause between turns stays a breath (phase 8 P6)", async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      expect(KEEP_TEACHING_PAUSE_MS).toBeLessThanOrEqual(300);
      const { prompts, speak } = await startVoice((prompt) => prompt === KEPT
        ? [{ event: "hang", data: {} }]
        : prompts.length === 1 ? [said("Here is the next slide."), tool("keep_teaching"), done] : [said("Sure."), done]);
      await speak();
      await waitFor(async () => {
        await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS); });
        expect(prompts).toHaveLength(2);
      });
      expect(prompts[1]).toBe(KEPT);
      await speak();
      await waitFor(() => expect(prompts).toHaveLength(3));
      expect(prompts[2]).toContain("Teach me the deck");
      await act(async () => { await vi.advanceTimersByTimeAsync(KEEP_TEACHING_PAUSE_MS * 5); });
      expect(prompts).toHaveLength(3);
    });
  });
});
