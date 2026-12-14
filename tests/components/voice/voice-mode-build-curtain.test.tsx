// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VoiceMode } from "@/components/voice/voice-mode";
import { CURTAIN_DELAY_MS, CURTAIN_RETRY_LINGER_MS } from "@/components/workspace/use-build-curtain";
import type { StartLocalMicVadOptions } from "@/lib/voice/local-mic-vad";
import { makeFakeAudioContext, makeFakeMediaStream, wallClockSeconds } from "../../support/fake-audio-output";
import { sseStream } from "../../support/server-sent-event-streams";

/** Building the board out of sight: fast replies, the build curtain and the saved canvas. */

describe("VoiceMode build curtain", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  /** Timers run on with the clock, so the page works as usual, and a test can skip a long wait at once. */
  const useSkippableTimers = () => vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ["setTimeout", "clearTimeout"] });
  const skip = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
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
    await waitFor(() => expect(turnBodies).toHaveLength(2));
    return { spokenTexts, turnBodies };
  }

  it("with fast replies on, a talker on the small model answers first and the chosen model builds from its brief", async () => {
    window.localStorage.setItem("synapse-local-voice-screen", JSON.stringify({ fastReplies: true }));
    window.localStorage.setItem("synapse-local-talker-session:ws-1:claude-code", "talker-0");
    const { spokenTexts, turnBodies } = await runFastReplyTurn();
    expect(turnBodies[0]).toMatchObject({
      role: "talker",
      model: "haiku",
      prompt: expect.stringMatching(/^What is a register\?\n\n.*transcribed from audio.*"Computing", page 1/),
      sessionId: "talker-0",
    });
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
    useSkippableTimers();
    window.localStorage.setItem("synapse-local-voice-screen", JSON.stringify({ fastReplies: true }));
    await runFastReplyTurn(false, undefined, [
      { event: "tool", data: { type: "preview_canvas", canvas: { grid: { columns: 1, rows: 1 }, elements: [] } } },
      { event: "hang", data: {} },
    ]);
    const pill = () => document.querySelector<HTMLElement>("[data-testid=voice-activity][data-building]");
    await waitFor(() => expect(pill()?.textContent).toContain("Putting it on screen"));
    await skip(CURTAIN_DELAY_MS + 200);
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
        openMic={async () => makeFakeMediaStream()}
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
    useSkippableTimers();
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
        openMic={async () => makeFakeMediaStream()}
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
    await skip(CURTAIN_RETRY_LINGER_MS);
    await waitFor(() => expect(curtain()).toBeNull());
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
    useSkippableTimers();
    // Audio time runs with the clock, so the call's start preview waits for the voice to say the words before it.
    vi.stubGlobal("AudioContext", makeFakeAudioContext({ currentTime: wallClockSeconds() }));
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
        openMic={async () => makeFakeMediaStream()}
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
    await skip(CURTAIN_DELAY_MS + 200);
    expect(document.querySelector("[data-board-curtain]")).toBeNull();
  });

  it("keeps working with an empty canvas when the saved canvas cannot be loaded", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fetchImpl = vi.fn(async () => new Response("nope", { status: 500 })) as unknown as typeof fetch;
    render(
      <VoiceMode providerId="claude-code" model="haiku" voice="eponine" origin="http://localhost:3000"
        helperProbe={{ status: "unreachable" }} workspaceSessionKey="ws-9" onClose={vi.fn()}
        openMic={async () => makeFakeMediaStream()} startVad={async () => ({ start: vi.fn(), pause: vi.fn(), destroy: vi.fn() })} fetchImpl={fetchImpl} />,
    );
    await waitFor(() => expect(warn).toHaveBeenCalledWith("[WorkspaceCanvas] could not load the saved canvas", expect.anything()));
    expect(document.querySelector("[data-canvas-board]")).toBeNull();
    expect(screen.getByTestId("voice-menu-button")).toBeTruthy();
    warn.mockRestore();
  });

});
