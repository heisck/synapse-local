// @vitest-environment jsdom
import { KEEP_TEACHING_PROMPT } from "@/lib/tools/lesson-pacing";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VoiceMode } from "@/components/voice/voice-mode";
import type { StartLocalMicVadOptions } from "@/lib/voice/local-mic-vad";

/** Chunk 34: the learner talks while the next part is built; the talker answers and the build goes on. */

/** The audio clock; a test moves it on to let what was spoken finish. */
const clock = { now: 0 };
/** Audio buffers started, to tell whether dropped words still played. */
const played = { count: 0 };

function makeFakeAudioContext() {
  return class FakeAudioContext {
    state = "running";
    get currentTime() { return clock.now; }
    destination = {};
    createBuffer(_ch: number, len: number, sampleRate: number) {
      const data = new Float32Array(len);
      return { duration: len / sampleRate, getChannelData: () => data };
    }
    createBufferSource() {
      const source = {
        buffer: null as unknown,
        connect: vi.fn(),
        start: vi.fn(() => { played.count += 1; setTimeout(() => source.onended?.(), 5); }),
        stop: vi.fn(),
        onended: null as (() => void) | null,
      };
      return source;
    }
    resume = vi.fn(async () => {});
    close = vi.fn(async () => {});
  };
}

const encoder = new TextEncoder();
const sse = (event: string, data: unknown) => encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);

/** A provider reply the test writes event by event, as a model still building. */
function liveReply(signal?: AbortSignal | null) {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const state = { aborted: false };
  const stream = new ReadableStream<Uint8Array>({ start(c) { controller = c; } });
  signal?.addEventListener("abort", () => {
    state.aborted = true;
    try { controller.error(new DOMException("Aborted", "AbortError")); } catch { /* closed */ }
  }, { once: true });
  return {
    stream,
    state,
    send: (event: string, data: unknown) => controller.enqueue(sse(event, data)),
    end: () => controller.close(),
  };
}

const CANVAS = { grid: { columns: 1, rows: 1 }, elements: [{ id: "pipe", kind: "text", title: "Pipeline", content: "source → front end", cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 } }] };

async function startBuildingTurn(options: { talker: Array<{ event: string; data: unknown }>; hangSpeechFor?: string; slowSpeechFor?: string; start?: "draft" | "spoken" | "unsaid" | "unfinished" | "speaking" | "nothing" }) {
  vi.stubGlobal("AudioContext", makeFakeAudioContext());
  clock.now = 0;
  let vadOptions: StartLocalMicVadOptions | undefined;
  const heard = ["Teach the compiler", "is this the front end?", "go on"];
  const spoken: string[] = [];
  const slow: { rest?: ReadableStreamDefaultController<Uint8Array> } = {};
  const turns: Array<{ body: Record<string, unknown>; reply?: ReturnType<typeof liveReply>; signal?: AbortSignal | null }> = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/v1/audio/transcriptions")) return new Response(JSON.stringify({ text: heard.shift() ?? "" }), { status: 200 });
    if (url.startsWith("/api/workspace/canvas")) return new Response(JSON.stringify({ canvas: { grid: { columns: 1, rows: 1 }, elements: [] } }), { status: 200 });
    if (url === "/api/conversation/stream") {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      if (body.role === "talker") {
        turns.push({ body, signal: init?.signal });
        const reply = liveReply(init?.signal);
        for (const item of options.talker) reply.send(item.event, item.data);
        reply.end();
        return new Response(reply.stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
      }
      const reply = liveReply(init?.signal);
      turns.push({ body, reply, signal: init?.signal });
      return new Response(reply.stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }
    if (url.endsWith("/v1/audio/speech")) {
      const text = (JSON.parse(String(init?.body)) as { input: string }).input;
      spoken.push(text);
      if (options.hangSpeechFor && text.includes(options.hangSpeechFor)) {
        return new Promise<Response>((_, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true }));
      }
      if (options.slowSpeechFor && text.includes(options.slowSpeechFor)) {
        // The first audio arrives, the rest is still being made.
        return new Response(new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(4800)); slow.rest = c; } }),
          { status: 200, headers: { "Content-Type": "audio/pcm", "X-Sample-Rate": "24000" } });
      }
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
      activeWorkstation={{ id: "ws-1", name: "Compilers", filePath: "/tmp/c.pdf", format: "pdf", fingerprint: "a".repeat(64), pageCount: 3, currentPage: 1, active: true, createdAt: "2026-11-18T00:00:00Z", lastOpenedAt: "2026-11-18T00:00:00Z" }}
      onClose={vi.fn()}
      openMic={async () => ({ getTracks: () => [{ stop: vi.fn() }] }) as unknown as MediaStream}
      startVad={async (opts) => { vadOptions = opts; return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() }; }}
      fetchImpl={fetchImpl}
    />,
  );
  await waitFor(() => expect(vadOptions).toBeDefined());
  fireEvent.click(screen.getByTestId("voice-menu-button"));
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));
  const speak = () => act(async () => { vadOptions!.onUtterance(new Float32Array(3200)); });
  await speak();
  await waitFor(() => expect(turns).toHaveLength(1));
  const builder = turns[0];
  // Nothing on screen is being built yet: speaking now is a new question, as before.
  expect(vadOptions!.isTutorThinking()).toBe(true);
  if (options.start === "nothing") return { vad: () => vadOptions!, speak, turns, builder, spoken, slow };
  if (options.start === "speaking") {
    // One model speaks, and its voice is still playing while it goes on writing its boxes.
    await act(async () => { builder.reply!.send("text", { text: "Let me draw the pipeline for you. " }); });
    await waitFor(() => expect(spoken.join(" ")).toContain("Let me draw the pipeline"));
    await waitFor(() => expect(vadOptions!.isTutorSpeaking()).toBe(true));
    return { vad: () => vadOptions!, speak, turns, builder, spoken, slow };
  }
  if (options.start === "unfinished") {
    // Half a sentence is written: the voice waits for the rest, so it has not said it yet.
    await act(async () => { builder.reply!.send("text", { text: "Let me draw the pipeline" }); });
    clock.now = 60;
    return { vad: () => vadOptions!, speak, turns, builder, spoken, slow };
  }
  if (options.start === "unsaid") {
    // Words are written and their speech is still being made: the voice has not said them yet.
    await act(async () => { builder.reply!.send("text", { text: "Let me draw the pipeline for you. " }); });
    await waitFor(() => expect(spoken.join(" ")).toContain("Let me draw the pipeline"));
    clock.now = 60;
    return { vad: () => vadOptions!, speak, turns, builder, spoken, slow };
  }
  if (options.start === "spoken") {
    // One model speaks first, then writes its boxes in one call the browser cannot see until it has run.
    await act(async () => { builder.reply!.send("text", { text: "Let me draw the pipeline for you. " }); });
    await waitFor(() => expect(spoken.join(" ")).toContain("Let me draw the pipeline"));
    expect(vadOptions!.isTutorSpeaking()).toBe(true);
    clock.now = 60;
  } else {
    // The model starts writing the next part's boxes.
    await act(async () => { builder.reply!.send("tool", { type: "preview_canvas", canvas: CANVAS }); });
  }
  await waitFor(() => expect(vadOptions!.isTutorThinking()).toBe(false));
  return { vad: () => vadOptions!, speak, turns, builder, spoken, slow };
}

describe("VoiceMode: talking while the next part is built (chunk 34)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it("lets the learner talk during a silent build: no barge-in, and the words are accepted", async () => {
    const { vad } = await startBuildingTurn({ talker: [] });
    expect(vad().isTutorSpeaking()).toBe(false);
    expect(vad().isTutorThinking()).toBe(false);
    expect(vad().canAcceptUtterance()).toBe(true);
  });

  it("treats a one-model reply that spoke and went quiet while it goes on as building: the talker answers, the build goes on", async () => {
    const { vad, speak, turns, builder } = await startBuildingTurn({ start: "spoken", talker: [
      { event: "text", data: { text: "The front end reads your code." } }, { event: "brief", data: { brief: "nothing to build" } }, { event: "done", data: { sessionId: "t-1" } },
    ] });
    expect(vad().isTutorSpeaking()).toBe(false);
    expect(vad().canAcceptUtterance()).toBe(true);
    await speak();
    await waitFor(() => expect(turns.filter((t) => t.body.role === "talker")).toHaveLength(1));
    expect(builder.reply!.state.aborted).toBe(false);
    await act(async () => {
      builder.reply!.send("tool", { type: "set_canvas", canvas: CANVAS });
      builder.reply!.send("done", { sessionId: "s-1" });
      builder.reply!.end();
    });
    await waitFor(() => expect(screen.getAllByText(/source → front end/).length).toBeGreaterThan(0));
    // The build was never sent again; a lesson turn chained after it may follow (phase 8 decision 13).
    expect(turns.filter((t) => t.body.role !== "talker" && !String(t.body.prompt).startsWith(KEEP_TEACHING_PROMPT))).toHaveLength(1);
  });

  it("stops only the voice when the learner talks over it during a build: the talker answers, then the held build words are spoken", async () => {
    const info = vi.spyOn(console, "info");
    const { vad, speak, turns, builder, spoken } = await startBuildingTurn({ start: "speaking", talker: [
      { event: "text", data: { text: "Yes, that is the front end." } }, { event: "brief", data: { brief: "nothing to build" } }, { event: "done", data: { sessionId: "t-1" } },
    ] });
    act(() => vad().onBargeIn());
    expect(info).toHaveBeenCalledWith("[voice-mode] barge-in during a build: the voice stops, the build goes on");
    expect(builder.reply!.state.aborted).toBe(false);
    // The learner has the floor: no barge-in again, their words will be accepted, and the build's words wait.
    expect(vad().isTutorSpeaking()).toBe(false);
    expect(vad().canAcceptUtterance()).toBe(true);
    await act(async () => { builder.reply!.send("text", { text: "Here is the pipeline. " }); });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(spoken.join(" ")).not.toContain("Here is the pipeline.");
    await speak();
    await waitFor(() => expect(turns.filter((t) => t.body.role === "talker")).toHaveLength(1));
    await waitFor(() => expect(spoken.join(" ")).toContain("Here is the pipeline."));
    expect(spoken.join(" ").indexOf("that is the front end")).toBeLessThan(spoken.join(" ").indexOf("Here is the pipeline."));
    // The boxes land when the voice has said the words before them.
    clock.now = 60;
    await act(async () => {
      builder.reply!.send("tool", { type: "set_canvas", canvas: CANVAS });
      builder.reply!.send("done", { sessionId: "s-1" });
      builder.reply!.end();
    });
    await waitFor(() => expect(screen.getAllByText(/source → front end/).length).toBeGreaterThan(0));
    // The build was never sent again; a lesson turn chained after it may follow (phase 8 decision 13).
    expect(turns.filter((t) => t.body.role !== "talker" && !String(t.body.prompt).startsWith(KEEP_TEACHING_PROMPT))).toHaveLength(1);
    info.mockRestore();
  });

  it("drops the rest of the words being voiced when the learner talks over them", async () => {
    const { vad, slow } = await startBuildingTurn({ start: "speaking", slowSpeechFor: "Let me draw", talker: [] });
    act(() => vad().onBargeIn());
    const before = played.count;
    await act(async () => {
      slow.rest!.enqueue(new Uint8Array(4800));
      slow.rest!.close();
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(played.count).toBe(before);
  });

  it("speaks the held build words again when the learner's words after a cut come to nothing", async () => {
    const { vad, turns, builder, spoken } = await startBuildingTurn({ start: "speaking", talker: [] });
    act(() => vad().onBargeIn());
    await act(async () => { builder.reply!.send("text", { text: "Here is the pipeline. " }); });
    // A click too short to be words: nothing is transcribed.
    await act(async () => { vad().onUtterance(new Float32Array(100)); });
    await waitFor(() => expect(spoken.join(" ")).toContain("Here is the pipeline."));
    expect(turns.filter((t) => t.body.role === "talker")).toHaveLength(0);
    expect(builder.reply!.state.aborted).toBe(false);
  });

  it("still stops the whole turn when the learner talks before the reply has said anything", async () => {
    const { vad, builder } = await startBuildingTurn({ start: "nothing", talker: [] });
    act(() => vad().onBargeIn());
    expect(builder.reply!.state.aborted).toBe(true);
  });

  it("does not count a reply whose written words are still being voiced as a quiet build", async () => {
    const { vad } = await startBuildingTurn({ start: "unsaid", hangSpeechFor: "Let me draw", talker: [] });
    // Still thinking: speaking now is a new question (barge-in), not an aside.
    expect(vad().isTutorThinking()).toBe(true);
  });

  it("does not count half a written sentence the voice is waiting to finish as a quiet build", async () => {
    const { vad } = await startBuildingTurn({ start: "unfinished", talker: [] });
    expect(vad().isTutorThinking()).toBe(true);
  });

  it("answers with the talker while the build goes on, then speaks the builder's words, and tells the model next turn", async () => {
    const { speak, turns, builder, spoken } = await startBuildingTurn({
      talker: [
        { event: "text", data: { text: "Yes, that's the front end." } },
        { event: "brief", data: { brief: "nothing to build" } },
        { event: "done", data: { sessionId: "talker-1" } },
      ],
    });
    await speak();
    await waitFor(() => expect(turns).toHaveLength(2));
    expect(turns[1].body).toMatchObject({ role: "talker", model: "haiku" });
    // The aside sends no view: its turn-start page and Slides switch would undo the builder's mid-reply changes (review).
    expect(turns[1].body).toMatchObject({ workspaceTools: true, workspaceSessionKey: "ws-1" });
    expect(turns[1].body.workspaceView).toBeUndefined();
    expect(turns[0].body.workspaceView).toMatchObject({ workstationId: "ws-1" });
    expect(String(turns[1].body.prompt).startsWith("is this the front end?\n")).toBe(true);
    await waitFor(() => expect(spoken.join(" ")).toContain("Yes, that's the front end."));
    expect(builder.reply!.state.aborted).toBe(false);

    await act(async () => {
      builder.reply!.send("tool", { type: "set_canvas", canvas: CANVAS });
      builder.reply!.send("text", { text: "Here is the pipeline." });
      builder.reply!.send("done", { sessionId: "builder-1" });
      builder.reply!.end();
    });
    await waitFor(() => expect(spoken.join(" ")).toContain("Here is the pipeline."));
    expect(spoken.join(" ").indexOf("front end")).toBeLessThan(spoken.join(" ").indexOf("Here is the pipeline."));
    expect(window.localStorage.getItem("synapse-local-talker-session:ws-1:claude-code")).toBe("talker-1");

    // The next request of the learner's model hears what was said during its build, once. That request is the lesson
    // going on by itself or the learner's next words, whichever comes first: under load either can (review: flaky).
    await speak();
    await waitFor(() => expect(turns.some((turn) => String(turn.body.prompt).startsWith("go on"))).toBe(true));
    const aside = '[While you were building, the learner said "is this the front end?" and the voice answered "Yes, that\'s the front end."]';
    const heard = turns.slice(2).filter((turn) => String(turn.body.prompt).includes(aside));
    expect(heard).toHaveLength(1);
    expect(turns.indexOf(heard[0])).toBe(2);
  });

  it("holds the builder's words while the talker answers, so the two never talk over each other", async () => {
    const { speak, turns, builder, spoken } = await startBuildingTurn({
      talker: [
        { event: "text", data: { text: "Good question, nearly done." } },
        { event: "brief", data: { brief: "nothing to build" } },
        { event: "done", data: { sessionId: "talker-1" } },
      ],
      hangSpeechFor: "nearly done",
    });
    await speak();
    await waitFor(() => expect(spoken.join(" ")).toContain("nearly done"));
    await act(async () => { builder.reply!.send("text", { text: "Here is the pipeline. " }); });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(spoken.join(" ")).not.toContain("Here is the pipeline.");
    expect(turns).toHaveLength(2);
  });

  it("stops only the talker's answer when the learner talks over it; the build goes on", async () => {
    const info = vi.spyOn(console, "info");
    const { vad, speak, turns, builder } = await startBuildingTurn({
      talker: [
        { event: "text", data: { text: "Good question, nearly done." } },
        { event: "brief", data: { brief: "nothing to build" } },
        { event: "done", data: { sessionId: "talker-1" } },
      ],
      hangSpeechFor: "nearly done",
    });
    await speak();
    await waitFor(() => expect(turns).toHaveLength(2));
    await act(async () => { vad().onBargeIn(); });
    await waitFor(() => expect(info).toHaveBeenCalledWith("[voice-mode] the learner cut the talker short; the build goes on"));
    expect(builder.reply!.state.aborted).toBe(false);
    info.mockRestore();
  });

  it.each([
    ["fails", [{ event: "error", data: { message: "talker CLI stopped" } }]],
    ["says nothing", [{ event: "brief", data: { brief: "nothing to build" } }, { event: "done", data: { sessionId: "talker-1" } }]],
  ])("stops the build and gives the learner's own model their words when the talker %s", async (_case, talker) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const info = vi.spyOn(console, "info");
    const { speak, turns, builder } = await startBuildingTurn({ talker });
    await speak();
    await waitFor(() => expect(turns).toHaveLength(3));
    expect(builder.reply!.state.aborted).toBe(true);
    expect(turns[2].body.role).toBeUndefined();
    expect(turns[2].body.model).toBe("sonnet");
    expect(String(turns[2].body.prompt).startsWith("is this the front end?")).toBe(true);
    expect(String(turns[2].body.prompt)).not.toContain("Its brief for you");
    expect(info).toHaveBeenCalledWith("[voice-mode] stopping the build for what the learner said", { why: "the talker gave no answer" });
    if (_case === "fails") {
      expect(error).toHaveBeenCalledWith("[voice-mode] the talker could not answer during the build", expect.objectContaining({ model: "haiku" }));
    }
    error.mockRestore();
    info.mockRestore();
  });

  it("stops the build and gives the learner's model the talker's brief when the learner asks for something new", async () => {
    const { speak, turns, builder, spoken } = await startBuildingTurn({
      talker: [
        { event: "text", data: { text: "Sure, let's look at the parse tree instead." } },
        { event: "brief", data: { brief: "medium: diagram. Show the parse tree for total = 2 + 7" } },
        { event: "done", data: { sessionId: "talker-1" } },
      ],
    });
    await speak();
    await waitFor(() => expect(turns).toHaveLength(3));
    expect(builder.reply!.state.aborted).toBe(true);
    expect(turns[2].body.role).toBeUndefined();
    expect(turns[2].body.model).toBe("sonnet");
    const prompt = String(turns[2].body.prompt);
    expect(prompt.startsWith("is this the front end?\n")).toBe(true);
    expect(prompt).toContain("[Its brief for you: medium: diagram. Show the parse tree for total = 2 + 7]");
    expect(prompt).toContain('already answered aloud: "Sure, let\'s look at the parse tree instead."');
    expect(spoken.join(" ")).toContain("parse tree instead");
  });
});
