// @vitest-environment jsdom
import { KEEP_TEACHING_PROMPT } from "@/lib/tools/lesson-pacing";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VoiceMode } from "@/components/voice/voice-mode";
import type { StartLocalMicVadOptions } from "@/lib/voice/local-mic-vad";
import { saveVoiceScreen } from "@/lib/voice/voice-screen";

/** Phase 8 decision 11: the voice plans parts, a builder session builds them, each shows when the voice reaches it. */

/** The audio clock; a test moves it on to let what was spoken finish. */
const clock = { now: 0 };
/** Audio buffers started, to tell whether dropped words still played. */
const played = { count: 0 };
/** Bytes of 24 kHz 16-bit audio each spoken chunk lasts: 4800 is 0.1 s. */
const speech = { bytes: 4800 };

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


const box = (id: string, content: string, column = 1) => ({ id, kind: "text", title: id, content, cell: { column, row: 1, columnSpan: 1, rowSpan: 1 } });
const board = (...elements: ReturnType<typeof box>[]) => ({ grid: { columns: Math.max(1, elements.length), rows: 1 }, elements });
const part = (id: string) => ({ id, title: id, shows: `the ${id} stage` });

async function startPartsTurn() {
  vi.stubGlobal("AudioContext", makeFakeAudioContext());
  clock.now = 0;
  saveVoiceScreen({ partsMode: true, showText: true });
  let vadOptions: StartLocalMicVadOptions | undefined;
  const spoken: string[] = [];
  const voices: Array<{ body: Record<string, unknown>; reply: ReturnType<typeof liveReply> }> = [];
  const builders: Array<{ body: Record<string, unknown>; reply: ReturnType<typeof liveReply> }> = [];
  const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/v1/audio/transcriptions")) return new Response(JSON.stringify({ text: "Teach the compiler" }), { status: 200 });
    if (url.startsWith("/api/workspace/canvas")) return new Response(JSON.stringify({ canvas: { grid: { columns: 1, rows: 1 }, elements: [] } }), { status: 200 });
    if (url === "/api/conversation/stream") {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      const reply = liveReply(init?.signal);
      (body.role === "builder" ? builders : voices).push({ body, reply });
      return new Response(reply.stream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
    }
    if (url.endsWith("/v1/audio/speech")) {
      spoken.push((JSON.parse(String(init?.body)) as { input: string }).input);
      return new Response(new ReadableStream<Uint8Array>({ start(c) { c.enqueue(new Uint8Array(speech.bytes)); c.close(); } }),
        { status: 200, headers: { "Content-Type": "audio/pcm", "X-Sample-Rate": "24000" } });
    }
    return new Response("{}", { status: 200 });
  }) as unknown as typeof fetch;

  const onSessionIdChange = vi.fn();
  const ui = (providerId: "claude-code" | "codex" = "claude-code", model = "haiku") => (
    <VoiceMode
      providerId={providerId}
      model={model}
      onSessionIdChange={onSessionIdChange}
      voice="eponine"
      origin="http://localhost:3000"
      helperProbe={{ status: "ready", version: 1, stt: true }}
      activeWorkstation={{ id: "ws-1", name: "Compilers", filePath: "/tmp/c.pdf", format: "pdf", fingerprint: "a".repeat(64), pageCount: 3, currentPage: 1, active: true, createdAt: "2026-11-18T00:00:00Z", lastOpenedAt: "2026-11-18T00:00:00Z" }}
      onClose={vi.fn()}
      openMic={async () => ({ getTracks: () => [{ stop: vi.fn() }] }) as unknown as MediaStream}
      startVad={async (opts) => { vadOptions = opts; return { start: vi.fn(), pause: vi.fn(), destroy: vi.fn() }; }}
      fetchImpl={fetchImpl}
    />
  );
  const { rerender } = render(ui());
  await waitFor(() => expect(vadOptions).toBeDefined());
  fireEvent.click(screen.getByTestId("voice-menu-button"));
  fireEvent.click(screen.getByRole("menuitemcheckbox", { name: /Hands-free/i }));
  await act(async () => { vadOptions!.onUtterance(new Float32Array(3200)); });
  await waitFor(() => expect(voices).toHaveLength(1));
  const voice = voices[0].reply;
  const send = (reply: ReturnType<typeof liveReply>, event: string, data: unknown) => act(async () => { reply.send(event, data); await new Promise((resolve) => setTimeout(resolve, 0)); });
  /** The voice plans parts and the browser starts the builder for them. */
  const plan = async (...ids: string[]) => {
    const count = builders.length;
    await send(voice, "tool", { type: "build_parts", parts: ids.map(part) });
    await waitFor(() => expect(builders).toHaveLength(count + 1));
    return builders[count].reply;
  };
  const element = (id: string) => document.querySelector<HTMLElement>(`[data-canvas-element="${id}"]`);
  const waiting = (id: string) => element(id)?.hasAttribute("data-waiting");
  /** What the page told the server about waits (keep_teaching, part_waiting). */
  const sceneAnswers = () => (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls
    .filter(([url]) => String(url) === "/api/workspace/scene")
    .map(([, init]) => JSON.parse(String((init as RequestInit).body)) as { requestId: string; scene: { status: string } });
  /** Switches the provider and model, as the learner's picker does, without closing voice mode. */
  const switchModel = (providerId: "claude-code" | "codex", model: string) => rerender(ui(providerId, model));
  return { voices, builders, voice, spoken, send, plan, element, waiting, sceneAnswers, onSessionIdChange, switchModel, vad: () => vadOptions! };
}

describe("VoiceMode: talk while building (phase 8 decision 11)", () => {
  afterEach(() => {
    speech.bytes = 4800;
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });


  it("keeps a part the builder made unseen, in its cell, until the voice reaches its show_part", async () => {
    const t = await startPartsTurn();
    await t.send(t.voice, "text", { text: "A compiler reads your code in stages. " });
    const builder = await t.plan("lexer");
    expect(t.builders[0].body).toMatchObject({ role: "builder", model: "haiku" });
    expect(String(t.builders[0].body.prompt)).toContain("1. lexer (lexer): the lexer stage");
    expect(String(t.builders[0].body.prompt)).toContain("Teach the compiler");
    expect(String(t.builders[0].body.prompt)).toContain("A compiler reads your code in stages.");
    expect(t.builders[0].body).not.toHaveProperty("workspaceView");
    await t.send(builder, "tool", { type: "set_canvas", canvas: board(box("lexer", "Splits code into tokens")), version: 2 });
    await waitFor(() => expect(t.element("lexer")).not.toBeNull());
    expect(t.waiting("lexer")).toBe(true);
    expect(t.element("lexer")!.getAttribute("aria-hidden")).toBe("true");
    expect(t.element("lexer")!.classList.contains("invisible")).toBe(true);
    await t.send(t.voice, "text", { text: "First the lexer splits it into words. " });
    await t.send(t.voice, "tool", { type: "show_part", id: "lexer" });
    clock.now = 60;
    await waitFor(() => expect(t.waiting("lexer")).toBe(false));
    expect(t.element("lexer")!.classList.contains("invisible")).toBe(false);
  });

  it("never speaks the builder's text", async () => {
    const t = await startPartsTurn();
    await t.send(t.voice, "text", { text: "Let us look at the stages. " });
    const builder = await t.plan("lexer");
    await t.send(builder, "text", { text: "I built the lexer box with three tokens. " });
    await t.send(t.voice, "text", { text: "Here is the first one. " });
    await waitFor(() => expect(t.spoken.join(" ")).toContain("Here is the first one"));
    expect(t.spoken.join(" ")).not.toContain("I built the lexer box");
    expect(document.body.textContent).not.toContain("I built the lexer box");
  });

  it("shows a part the voice released before it was built as soon as the builder's board lands", async () => {
    const t = await startPartsTurn();
    await t.send(t.voice, "text", { text: "The lexer comes first. " });
    const builder = await t.plan("lexer");
    // The server's show_part timed out: the voice went on before the box existed.
    await t.send(t.voice, "tool", { type: "show_part", id: "lexer" });
    clock.now = 60;
    await new Promise((resolve) => setTimeout(resolve, 80));
    await t.send(builder, "tool", { type: "set_canvas", canvas: board(box("lexer", "Tokens")), version: 3 });
    await waitFor(() => expect(t.element("lexer")).not.toBeNull());
    expect(t.waiting("lexer")).toBe(false);
  });

  it("shows parts the voice never reached when the turn ends, with a warning", async () => {
    const warn = vi.spyOn(console, "warn");
    const t = await startPartsTurn();
    await t.send(t.voice, "text", { text: "Two stages today. " });
    const builder = await t.plan("lexer", "parser");
    await t.send(builder, "tool", { type: "set_canvas", canvas: board(box("lexer", "Tokens"), box("parser", "Tree", 2)), version: 4 });
    await t.send(t.voice, "tool", { type: "show_part", id: "lexer" });
    await t.send(t.voice, "text", { text: "That is the lexer. " });
    await act(async () => { builder.end(); t.voice.end(); });
    clock.now = 60;
    await waitFor(() => expect(t.waiting("parser")).toBe(false));
    expect(t.waiting("lexer")).toBe(false);
    // lexer's show_part came and was still queued behind the voice when the reply ended: it is no leftover (p3l eval).
    const leftover = warn.mock.calls.find(([message]) => String(message).includes("[Parts] the voice ended without showing these parts"));
    expect(leftover?.[1]).toEqual({ ids: ["parser"] });
  });

  it("asks for the next lesson reply while the builder still builds, and settles only the earlier reply's parts (p9l eval)", async () => {
    const warn = vi.spyOn(console, "warn");
    const t = await startPartsTurn();
    await t.send(t.voice, "text", { text: "Two stages today. " });
    const first = await t.plan("lexer", "scanner");
    await t.send(t.voice, "tool", { type: "show_part", id: "lexer" });
    await t.send(t.voice, "text", { text: "That is the lexer. " });
    await t.send(t.voice, "tool", { type: "keep_teaching" });
    await act(async () => { t.voice.send("done", { sessionId: "s-1" }); t.voice.end(); });
    // The builder is still writing the first reply's parts: the next lesson request does not wait for it.
    await waitFor(() => expect(t.voices).toHaveLength(2));
    expect(String(t.voices[1].body.prompt)).toContain(KEEP_TEACHING_PROMPT);
    // The server keeps the first reply's plan, so scanner, still being built, is not refused as outside it (p11h).
    expect(t.voices[1].body.continuesLesson).toBe(true);
    expect(t.voices[0].body.continuesLesson).toBeUndefined();
    expect(first.state.aborted).toBe(false);
    const next = t.voices[1].reply;
    await t.send(next, "text", { text: "Next comes the parser. " });
    await t.send(next, "tool", { type: "build_parts", parts: [part("parser")] });
    await t.send(first, "tool", { type: "set_canvas", canvas: board(box("lexer", "Tokens"), box("scanner", "Chars", 2)), version: 5 });
    await act(async () => { first.end(); });
    await waitFor(() => expect(t.builders).toHaveLength(2));
    await t.send(t.builders[1].reply, "tool", { type: "set_canvas", canvas: board(box("lexer", "Tokens"), box("scanner", "Chars", 2), box("parser", "Tree", 3)), version: 6 });
    clock.now = 60;
    await waitFor(() => expect(t.waiting("scanner")).toBe(false));
    // The first reply never reached scanner, so it shows as that reply settles; parser waits for the new reply's voice.
    expect(warn).toHaveBeenCalledWith("[Parts] the voice ended without showing these parts; they show as it finishes", { ids: ["scanner"] });
    expect(t.waiting("parser")).toBe(true);
  });

  it("holds a builder board behind an earlier voice change still waiting for speech, so that change does not show early", async () => {
    const t = await startPartsTurn();
    await t.send(t.voice, "text", { text: "Here is the old table. " });
    await t.send(t.voice, "tool", { type: "set_canvas", canvas: board(box("old_table", "rows")), version: 10 });
    clock.now = 60;
    await waitFor(() => expect(t.element("old_table")).not.toBeNull());
    clock.now = 0;
    await t.send(t.voice, "text", { text: "That was the table; now something new begins here. " });
    const builder = await t.plan("lexer");
    // The server hid the table as the voice planned (held for speech), then the builder built on the cleared board.
    await t.send(t.voice, "tool", { type: "set_canvas", canvas: board({ ...box("old_table", "rows"), hidden: true } as ReturnType<typeof box>), version: 11 });
    await t.send(builder, "tool", { type: "set_canvas", canvas: board({ ...box("old_table", "rows"), hidden: true } as ReturnType<typeof box>, box("lexer", "Tokens", 2)), version: 12 });
    expect(t.element("old_table")).not.toBeNull();
    expect(t.element("lexer")).toBeNull();
    clock.now = 120;
    await waitFor(() => expect(t.element("lexer")).not.toBeNull());
    expect(t.element("old_table")).toBeNull();
    expect(t.waiting("lexer")).toBe(true);
  });

  it("ends show_part's wait for the builder only as the voice's speech nears its end, so the voice talks on without a silence", async () => {
    speech.bytes = 24000 * 2 * 10;
    const t = await startPartsTurn();
    await t.plan("lexer");
    await t.send(t.voice, "text", { text: "A compiler reads your code in stages, and the first stage is the lexer" });
    await t.send(t.voice, "tool", { type: "part_waiting", id: "lexer", requestId: "wait-1" });
    await waitFor(() => expect(t.spoken.join(" ")).toContain("the first stage is the lexer"));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
    expect(t.sceneAnswers()).toEqual([]);
    // Two chunks of 10 s: the answer goes 4 s (the first lead, MIN_KEEP_TEACHING_LEAD_S) before the voice ends, at 16 s.
    expect(t.spoken).toHaveLength(2);
    clock.now = 15;
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
    expect(t.sceneAnswers()).toEqual([]);
    clock.now = 16.5;
    await waitFor(() => expect(t.sceneAnswers()).toEqual([{ requestId: "wait-1", scene: { status: "voice_needs_words" } }]));
    t.voice.end();
  });

  it("briefs a queued builder with the learner's words and measurement from when its parts were planned, not a chained reply's (review)", async () => {
    const t = await startPartsTurn();
    await t.send(t.voice, "text", { text: "Two stages today. " });
    const first = await t.plan("lexer");
    // The second batch waits behind the first builder run while the next lesson reply is chained.
    await t.send(t.voice, "tool", { type: "build_parts", parts: [part("parser")] });
    await t.send(t.voice, "tool", { type: "keep_teaching" });
    await act(async () => { t.voice.send("done", { sessionId: "s-1" }); t.voice.end(); });
    await waitFor(() => expect(t.voices).toHaveLength(2));
    expect(t.builders).toHaveLength(1);
    await act(async () => { first.end(); });
    await waitFor(() => expect(t.builders).toHaveLength(2));
    const prompt = String(t.builders[1].body.prompt);
    expect(prompt).toContain('[The learner said: "Teach the compiler"]');
    expect(prompt).not.toContain(KEEP_TEACHING_PROMPT);
    expect(prompt).toContain("1. parser");
  });

  it("treats a shown part the voice plans again as new: it needs its own show_part or shows as the reply settles (review)", async () => {
    const warn = vi.spyOn(console, "warn");
    const t = await startPartsTurn();
    await t.send(t.voice, "text", { text: "The lexer first. " });
    const first = await t.plan("lexer");
    await t.send(first, "tool", { type: "set_canvas", canvas: board(box("lexer", "Tokens")), version: 4 });
    await t.send(t.voice, "tool", { type: "show_part", id: "lexer" });
    await t.send(t.voice, "text", { text: "Let me redo it with kinds. " });
    await act(async () => { first.end(); });
    await t.send(t.voice, "tool", { type: "build_parts", parts: [part("lexer")] });
    await waitFor(() => expect(t.builders).toHaveLength(2));
    await t.send(t.builders[1].reply, "tool", { type: "set_canvas", canvas: board(box("lexer", "Tokens and kinds")), version: 5 });
    await act(async () => { t.builders[1].reply.end(); t.voice.end(); });
    clock.now = 60;
    await waitFor(() => expect(t.waiting("lexer")).toBe(false));
    expect(warn).toHaveBeenCalledWith("[Parts] the voice ended without showing these parts; they show as it finishes", { ids: ["lexer"] });
  });

  it("saves the voice's session with its reply style, and starts a new builder conversation after a provider change (review)", async () => {
    const t = await startPartsTurn();
    await t.send(t.voice, "text", { text: "The lexer first. " });
    const first = await t.plan("lexer");
    await act(async () => {
      first.send("done", { sessionId: "b-claude" });
      first.end();
      t.voice.send("done", { sessionId: "s-claude" });
      t.voice.end();
    });
    await waitFor(() => expect(t.onSessionIdChange).toHaveBeenCalledWith("s-claude", { partsMode: true }));
    // The builder's own conversation is never saved as the voice's.
    expect(t.onSessionIdChange.mock.calls.map(([id]) => id)).not.toContain("b-claude");
    clock.now = 60;

    // Same provider and model: the builder resumes its conversation. The lesson may go on by itself first, so the
    // learner's request is found by its words.
    const sent = t.voices.length;
    await act(async () => { t.vad().onUtterance(new Float32Array(3200)); });
    const learnerVoice = () => t.voices.slice(sent).find((each) => String(each.body.prompt).startsWith("Teach the compiler"));
    await waitFor(() => expect(learnerVoice()).toBeDefined());
    const built = t.builders.length;
    await t.send(learnerVoice()!.reply, "tool", { type: "build_parts", parts: [part("parser")] });
    await waitFor(() => expect(t.builders).toHaveLength(built + 1));
    expect(t.builders[built].body.sessionId).toBe("b-claude");
    await act(async () => { t.builders[built].reply.end(); learnerVoice()!.reply.end(); });
    clock.now = 120;

    // Another provider cannot resume a Claude Code session: its builder starts fresh.
    t.switchModel("codex", "gpt-6-luna");
    await act(async () => { t.vad().onUtterance(new Float32Array(3200)); });
    const codexVoice = () => t.voices.find((each) => each.body.providerId === "codex");
    await waitFor(() => expect(codexVoice()).toBeDefined());
    await t.send(codexVoice()!.reply, "tool", { type: "build_parts", parts: [part("checker")] });
    const codexBuilder = () => t.builders.find((each) => each.body.providerId === "codex");
    await waitFor(() => expect(codexBuilder()).toBeDefined());
    expect(codexBuilder()!.body.model).toBe("gpt-6-luna");
    expect(codexBuilder()!.body.sessionId).toBeUndefined();
    codexVoice()!.reply.end();
  });

  it("answers keep_teaching earlier once the model has been slow to speak again after it (p12h: Haiku took 8 s, the lead was 4 s)", async () => {
    speech.bytes = 24000 * 2 * 10;
    const info = vi.spyOn(console, "info");
    const realNow = performance.now.bind(performance);
    const shift = { ms: 0 };
    vi.spyOn(performance, "now").mockImplementation(() => realNow() + shift.ms);
    const t = await startPartsTurn();
    const caughtUp = (requestId: string) => t.sceneAnswers().some((each) => each.requestId === requestId && each.scene.status === "voice_caught_up");
    const tick = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 200)); });
    await t.send(t.voice, "text", { text: "A compiler reads your code in stages, and the first stage is the lexer" });
    await t.send(t.voice, "tool", { type: "keep_teaching", requestId: "kt-1" });
    await waitFor(() => expect(t.spoken).toHaveLength(2));
    clock.now = 16.5;
    await waitFor(() => expect(caughtUp("kt-1")).toBe(true));
    // The model takes 9 s to speak again: the next lead is 9 s plus the 1 s margin.
    shift.ms += 9000;
    await t.send(t.voice, "text", { text: "Next comes the parser, which builds a tree" });
    expect(info).toHaveBeenCalledWith("[voice-mode] keep_teaching: the model spoke again", expect.objectContaining({ providerId: "claude-code", seconds: 9, nextLeadS: 10 }));
    await t.send(t.voice, "tool", { type: "keep_teaching", requestId: "kt-2" });
    await waitFor(() => expect(t.spoken).toHaveLength(3));
    // The voice now ends at 30 s: answered at 20 s, not at 26 s.
    clock.now = 19.5;
    await tick();
    expect(caughtUp("kt-2")).toBe(false);
    clock.now = 20.5;
    await waitFor(() => expect(caughtUp("kt-2")).toBe(true));
    t.voice.end();
  });

  it("logs a builder that fails with the provider and the parts, and lets the voice finish", async () => {
    const error = vi.spyOn(console, "error");
    const t = await startPartsTurn();
    await t.send(t.voice, "text", { text: "Let us build it. " });
    const builder = await t.plan("lexer");
    await t.send(builder, "error", { message: "builder crashed" });
    await act(async () => { builder.end(); });
    await waitFor(() => expect(error.mock.calls.some(([message, context]) => String(message).includes("[Parts] builder failed") && JSON.stringify(context).includes("lexer"))).toBe(true));
    await t.send(t.voice, "text", { text: "Moving on. " });
    await waitFor(() => expect(t.spoken.join(" ")).toContain("Moving on"));
  });
});
