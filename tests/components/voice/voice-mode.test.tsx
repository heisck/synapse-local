// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VoiceMode } from "@/components/voice/voice-mode";
import { FRAMED_SPEECH_TYPE } from "@/lib/speech/pocket-tts-client";
import type { StartLocalMicVadOptions, VadHandle } from "@/lib/voice/local-mic-vad";
import { makeFakeAudioContext, makeFakeMediaStream, speechFrame, wallClockSeconds } from "../../support/fake-audio-output";
import { sseStream } from "../../support/server-sent-event-streams";
import { PHYSIOLOGY_WORKSTATION } from "../../support/workspace-fixtures";

/** A spoken turn: the mic, speech to text, the streamed reply, read-along speech, barge-in and mute. */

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
    const fakeStream = makeFakeMediaStream();
    const openMic = vi.fn(async () => fakeStream);
    const startVad = vi.fn(async (options: StartLocalMicVadOptions) => {
      vadOptions = options;
      return vadHandle;
    });

    const spokenPrompts: string[] = [];
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/v1/audio/transcriptions")) {
        return new Response(JSON.stringify({ text: "Show me a loop" }), { status: 200 });
      }
      if (url === "/api/conversation/stream") {
        spokenPrompts.push(JSON.parse(String(init?.body)).prompt);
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
    expect(onSessionIdChange).toHaveBeenCalledWith("sess-voice-1");
    // The app, not the learner's words, says the words were heard through speech recognition.
    expect(spokenPrompts[0]).toMatch(/^\(Not spoken: the learner said this aloud and speech recognition wrote it down[^)]*\)\n\nShow me a loop/);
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

  it("shows \"Listening to you…\" only while the speech detector hears speech, and never when muted", async () => {
    let vadOptions: StartLocalMicVadOptions | undefined;
    const vadHandle: VadHandle = { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() };
    render(
      <VoiceMode
        providerId="claude-code"
        model="haiku"
        voice="eponine"
        origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }}
        onClose={vi.fn()}
        openMic={async () => makeFakeMediaStream()}
        startVad={async (options) => {
          vadOptions = options;
          return vadHandle;
        }}
        fetchImpl={vi.fn() as unknown as typeof fetch}
      />,
    );
    await waitFor(() => expect(vadOptions).toBeDefined());
    fireEvent.click(screen.getByTestId("voice-menu-button"));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));

    act(() => vadOptions!.onVadLevel(0.9));
    expect(screen.getByText("Listening to you…")).toBeTruthy();
    act(() => vadOptions!.onVadLevel(0.05));
    expect(screen.queryByText("Listening to you…")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /^Mute/i }));
    act(() => vadOptions!.onVadLevel(0.9));
    expect(screen.queryByText("Listening to you…")).toBeNull();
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
        openMic={async () => makeFakeMediaStream()}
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
        openMic={async () => makeFakeMediaStream()}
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

  it("can teach the open page and take typed answers when microphone permission is denied", async () => {
    vi.stubGlobal("AudioContext", makeFakeAudioContext());
    const prompts: string[] = [];
    const speech: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      if (input === "/api/conversation/stream") {
        prompts.push(JSON.parse(String(init?.body)).prompt);
        return new Response(sseStream([
          { event: "text", data: { text: "Which one goes first?" } },
          { event: "done", data: { sessionId: "lesson" } },
        ]));
      }
      if (String(input).endsWith("/speech")) {
        speech.push(JSON.parse(String(init?.body)).pace);
        return new Response(new Uint8Array(4800));
      }
      return new Response("{}", { status: 404 });
    };
    const done = vi.fn();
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
        fetchImpl={fetchImpl}
        activeWorkstation={{ ...PHYSIOLOGY_WORKSTATION, currentPage: 3 }}
        onTurnComplete={done}
      />,
    );

    await waitFor(() => expect(screen.getByText("Permission denied")).toBeTruthy());
    expect(screen.queryByRole("button", { name: "Hold to talk" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Mute microphone" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Teach me" }));
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(prompts[0]).toContain("page 3");
    // A button press is the app's own request, not the learner's typing.
    expect(prompts[0]).not.toContain("the learner typed this");
    fireEvent.click(screen.getByRole("button", { name: "Type a message" }));
    const field = screen.getByRole("textbox", { name: "Message to tutor" });
    fireEvent.change(field, { target: { value: "   " } });
    fireEvent.submit(field.closest("form")!);
    expect(prompts).toHaveLength(1);
    fireEvent.change(field, { target: { value: "  I lost my place  " } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    await waitFor(() => expect(done).toHaveBeenCalledTimes(2));
    expect(prompts[1]).toMatch(/^\(Not spoken: the learner typed this[^)]*\)\n\nI lost my place$/);
    expect(speech).toEqual(["gentle", "gentle"]);
  });

  it("opens the Type box with the tutor's hint when it asks for a typed answer, and sends the answer as typed", async () => {
    vi.stubGlobal("AudioContext", makeFakeAudioContext({ currentTime: wallClockSeconds() }));
    const prompts: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      if (input === "/api/conversation/stream") {
        prompts.push(JSON.parse(String(init?.body)).prompt);
        return new Response(sseStream(prompts.length === 1 ? [
          { event: "text", data: { text: "Write the line that prints each item." } },
          { event: "tool", data: { type: "open_typing_box", hint: "Type the missing line" } },
          { event: "done", data: { sessionId: "lesson" } },
        ] : [
          { event: "text", data: { text: "Exactly right." } },
          { event: "done", data: { sessionId: "lesson" } },
        ]));
      }
      if (String(input).endsWith("/speech")) {
        return new Response(new Uint8Array(4800), { status: 200, headers: { "Content-Type": "audio/pcm", "X-Sample-Rate": "24000" } });
      }
      return new Response("{}", { status: 404 });
    };
    const done = vi.fn();
    render(
      <VoiceMode providerId="claude-code" model="haiku" voice="eponine" origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }} onClose={vi.fn()}
        openMic={async () => { throw new Error("Permission denied"); }} startVad={vi.fn()} fetchImpl={fetchImpl}
        activeWorkstation={{ ...PHYSIOLOGY_WORKSTATION, currentPage: 3 }} onTurnComplete={done} />,
    );
    await waitFor(() => expect(screen.getByText("Permission denied")).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Teach me" }));
    const field = await screen.findByRole("textbox", { name: "Message to tutor" }, { timeout: 4000 });
    expect(field.getAttribute("placeholder")).toBe("Type the missing line");
    // An answer in code keeps its line breaks: Shift+Enter is a new line, Enter sends.
    fireEvent.change(field, { target: { value: "for item in items:\n    print(item)" } });
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });
    expect(prompts).toHaveLength(1);
    fireEvent.keyDown(field, { key: "Enter" });
    await waitFor(() => expect(done).toHaveBeenCalledTimes(2));
    expect(prompts[1]).toMatch(/the learner typed this[^)]*\)\n\nfor item in items:\n    print\(item\)$/);
    // Sent: the box closes and the controls come back.
    expect(screen.queryByRole("textbox", { name: "Message to tutor" })).toBeNull();
    expect(screen.getByRole("button", { name: "Type a message" })).toBeTruthy();
  });

  it("closes the tutor's Type box when the learner answers out loud instead", async () => {
    vi.stubGlobal("AudioContext", makeFakeAudioContext({ currentTime: wallClockSeconds() }));
    let vadOptions: StartLocalMicVadOptions | undefined;
    const prompts: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.endsWith("/v1/audio/transcriptions")) {
        return new Response(JSON.stringify({ text: prompts.length === 0 ? "Quiz me" : "print each item" }), { status: 200 });
      }
      if (url === "/api/conversation/stream") {
        prompts.push(JSON.parse(String(init?.body)).prompt);
        return new Response(sseStream(prompts.length === 1 ? [
          { event: "text", data: { text: "Write the line that prints each item." } },
          { event: "tool", data: { type: "open_typing_box", hint: "Type the missing line" } },
          { event: "done", data: { sessionId: "lesson" } },
        ] : [
          { event: "text", data: { text: "Exactly right." } },
          { event: "done", data: { sessionId: "lesson" } },
        ]));
      }
      if (url.endsWith("/speech")) {
        return new Response(new Uint8Array(4800), { status: 200, headers: { "Content-Type": "audio/pcm", "X-Sample-Rate": "24000" } });
      }
      return new Response("{}", { status: 404 });
    };
    const done = vi.fn();
    render(
      <VoiceMode providerId="claude-code" model="haiku" voice="eponine" origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }} onClose={vi.fn()}
        openMic={async () => makeFakeMediaStream()}
        startVad={async (options) => {
          vadOptions = options;
          return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() };
        }}
        fetchImpl={fetchImpl} onTurnComplete={done} />,
    );
    await waitFor(() => expect(vadOptions).toBeDefined());
    fireEvent.click(screen.getByTestId("voice-menu-button"));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));

    await act(async () => {
      vadOptions!.onUtterance(new Float32Array(3200));
    });
    await screen.findByRole("textbox", { name: "Message to tutor" }, { timeout: 4000 });
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));

    await act(async () => {
      vadOptions!.onUtterance(new Float32Array(3200));
    });
    await waitFor(() => expect(prompts).toHaveLength(2));
    expect(prompts[1]).toContain("print each item");
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "Message to tutor" })).toBeNull());
  });

  it("never opens a Type box from a turn the learner cut off before its question was spoken", async () => {
    // The audio clock stands still until the learner cuts in, so the question is never heard.
    let clock = 0;
    vi.stubGlobal("AudioContext", makeFakeAudioContext({ currentTime: () => clock }));
    const prompts: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url === "/api/conversation/stream") {
        prompts.push(JSON.parse(String(init?.body)).prompt);
        return new Response(sseStream(prompts.length === 1 ? [
          { event: "text", data: { text: "Here is a long build up before the question. Write the line that prints each item." } },
          { event: "tool", data: { type: "open_typing_box", hint: "Type the missing line" } },
          { event: "hang", data: {} },
        ] : [
          { event: "text", data: { text: "Sure, back we go." } },
          { event: "done", data: { sessionId: "lesson" } },
        ], init?.signal));
      }
      if (url.endsWith("/speech")) {
        return new Response(new Uint8Array(4800), { status: 200, headers: { "Content-Type": "audio/pcm", "X-Sample-Rate": "24000" } });
      }
      return new Response("{}", { status: 404 });
    };
    const done = vi.fn();
    render(
      <VoiceMode providerId="claude-code" model="haiku" voice="eponine" origin="http://localhost:3000"
        helperProbe={{ status: "ready", version: 1, stt: true }} onClose={vi.fn()}
        openMic={async () => { throw new Error("Permission denied"); }} startVad={vi.fn()}
        fetchImpl={fetchImpl} onTurnComplete={done} />,
    );
    const typeOnce = async (words: string) => {
      fireEvent.click(await screen.findByRole("button", { name: "Type a message" }));
      fireEvent.change(screen.getByRole("textbox", { name: "Message to tutor" }), { target: { value: words } });
      fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    };

    await typeOnce("Quiz me");
    await waitFor(() => expect(prompts).toHaveLength(1));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(screen.queryByRole("textbox", { name: "Message to tutor" })).toBeNull();

    await typeOnce("Wait, go back");
    clock = 100;
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    await act(async () => {
      await new Promise((r) => setTimeout(r, 500));
    });
    expect(prompts).toHaveLength(2);
    expect(screen.queryByRole("textbox", { name: "Message to tutor" })).toBeNull();
  });

  it("lets the learner retry a stalled slide from the last words without making automatic requests", async () => {
    let clock = 0;
    vi.stubGlobal("AudioContext", makeFakeAudioContext({ currentTime: () => clock }));
    const turns: { prompt: string; signal?: AbortSignal | null }[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      if (input === "/api/conversation/stream") {
        turns.push({ prompt: JSON.parse(String(init?.body)).prompt, signal: init?.signal });
        return new Response(sseStream([
          { event: "text", data: { text: "Ama goes first.\n" } },
          { event: "hang", data: {} },
        ], init?.signal));
      }
      if (String(input).endsWith("/v1/audio/speech")) {
        return new Response(new Uint8Array(48000), { headers: { "Content-Type": "audio/pcm", "X-Sample-Rate": "24000" } });
      }
      return Response.json({ canvas: { grid: { columns: 1, rows: 1 }, elements: [] } });
    };
    render(<VoiceMode providerId="claude-code" model="haiku" voice="eponine"
      origin="http://localhost:3000" helperProbe={{ status: "ready", version: 1, stt: true }}
      activeWorkstation={PHYSIOLOGY_WORKSTATION} fetchImpl={fetchImpl} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Teach me" }));
    await screen.findByRole("button", { name: "Replay last 10 seconds" });
    clock = 6;
    await screen.findByText("Preparing the next part…");
    expect(screen.queryByText("Try again")).toBeNull();
    clock = 18;
    const retry = await screen.findByRole("button", { name: "Try again" });
    expect(turns).toHaveLength(1);
    fireEvent.click(retry);
    await waitFor(() => expect(turns).toHaveLength(2));
    expect(turns[0].signal?.aborted).toBe(true);
    expect(turns[1].prompt).toContain("Ama goes first.");
    expect(screen.queryByText("Try again")).toBeNull();
  });

  it("asks for a simpler explanation of the paused sentence, leaving out speech queued ahead", async () => {
    let clock = 0;
    const Audio = makeFakeAudioContext({ currentTime: () => clock });
    vi.stubGlobal("AudioContext", class extends Audio {
      suspend = vi.fn(async () => { this.state = "suspended"; });
    });
    const prompts: string[] = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      if (input === "/api/conversation/stream") {
        prompts.push(JSON.parse(String(init?.body)).prompt);
        return new Response(sseStream([
          { event: "text", data: { text: "Ama arrives first. Yaw arrives later." } },
          { event: "hang", data: {} },
        ], init?.signal));
      }
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          for (const index of [0, 1]) {
            controller.enqueue(speechFrame(0x4d, new Uint8Array([0, 0, 0, index])));
            controller.enqueue(speechFrame(0x41, new Uint8Array(48000)));
          }
          controller.close();
        },
      });
      return new Response(body, { headers: { "Content-Type": FRAMED_SPEECH_TYPE, "X-Sample-Rate": "24000" } });
    };
    render(<VoiceMode providerId="claude-code" model="haiku" voice="eponine"
      origin="http://localhost:3000" helperProbe={{ status: "ready", version: 1, stt: true }}
      fetchImpl={fetchImpl} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Type a message" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "Teach me" } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    const pause = await screen.findByRole("button", { name: "Pause lesson" });
    clock = 0.5;
    fireEvent.click(pause);
    fireEvent.click(await screen.findByRole("button", { name: "Explain again" }));
    await waitFor(() => expect(prompts).toHaveLength(2));
    expect(prompts[1]).toContain("Ama arrives first.");
    expect(prompts[1]).not.toContain("Yaw");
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
        controller.enqueue(speechFrame(0x4d, unitZero));
        controller.enqueue(speechFrame(0x41, pcm));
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
        openMic={async () => makeFakeMediaStream()}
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
        openMic={async () => makeFakeMediaStream()}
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
        openMic={async () => makeFakeMediaStream()}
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
        pace: "gentle",
      },
    ]);
  });

});
