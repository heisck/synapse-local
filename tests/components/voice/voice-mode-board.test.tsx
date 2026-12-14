// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VoiceMode } from "@/components/voice/voice-mode";
import type { StartLocalMicVadOptions } from "@/lib/voice/local-mic-vad";
import { makeFakeAudioContext, makeFakeMediaStream, wallClockSeconds } from "../../support/fake-audio-output";
import { sseStream } from "../../support/server-sent-event-streams";

/** The board a reply builds: tool events, slides, changes held for the voice, and the boxes it lights. */

describe("VoiceMode board", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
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
            // A reply that turns a page and ends on a statement goes on by itself (decision 48); ending on a question
            // waits for the learner, so this fake, which answers every turn alike, is asked once.
            { event: "text", data: { text: "Here is Example 1 on page 12. Can you see it?" } },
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

    await waitFor(() => expect(onWorkstationPageChange).toHaveBeenCalledWith(12));
    // The page change is the stream's first event; the zoom and the speech fetch come after it, so wait for them too.
    await waitFor(() => {
      expect(screen.getByTestId("slide-viewer").getAttribute("data-page")).toBe("12");
      expect(screen.getByTestId("focused-element-box")).toBeTruthy();
      expect(spokenTexts).toEqual(["Here is Example one on page twelve. Can you see it?"]);
    });
  });

  it("holds slide changes and zooms to the voice, in the order they were called (chunk 33)", async () => {
    // The shared fake's clock stands still; held commands run when the audio clock passes their chunk's end.
    vi.stubGlobal("AudioContext", makeFakeAudioContext({ currentTime: wallClockSeconds() }));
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
        onWorkstationPageChange={onWorkstationPageChange} onClose={vi.fn()} openMic={async () => makeFakeMediaStream()}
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
        onWorkstationPageChange={onWorkstationPageChange} onClose={vi.fn()} openMic={async () => makeFakeMediaStream()}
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
        onClose={vi.fn()} openMic={async () => makeFakeMediaStream()}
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
    vi.stubGlobal("AudioContext", makeFakeAudioContext({ currentTime: wallClockSeconds() }));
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
        onWorkstationPageChange={onWorkstationPageChange} onClose={vi.fn()} openMic={async () => makeFakeMediaStream()}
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
    vi.stubGlobal("AudioContext", makeFakeAudioContext({ currentTime: wallClockSeconds() }));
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
        onClose={vi.fn()} openMic={async () => makeFakeMediaStream()}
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
    vi.stubGlobal("AudioContext", makeFakeAudioContext({ currentTime: wallClockSeconds() }));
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
        onClose={vi.fn()} openMic={async () => makeFakeMediaStream()}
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

});
