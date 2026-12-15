// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PlanMode } from "@/components/plan/plan-mode";
import { PlanAiAnswerStage } from "@/components/plan/plan-voice-ask";
import { createValueStore, type ValueStore } from "@/lib/state/create-value-store";
import type { CanvasState } from "@/lib/workspace/canvas-state";
import { createEmptyProgress, type CoursePlanMap, type GeneratedNodeContent } from "@/lib/plan/plan-types";
import { EMPTY_CANVAS } from "@/lib/workspace/canvas-state";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";

const mockOpenMic = vi.fn();
const mockTranscribe = vi.fn();

vi.mock("@/lib/voice/local-mic-vad", () => ({
  openNoiseSuppressedMic: () => mockOpenMic(),
  transcribeSpeechUtterance: (pcm: Float32Array, options: { signal: AbortSignal }) => mockTranscribe(pcm, options),
}));

const FINGERPRINT = "f".repeat(64);

const WORKSTATION: WorkstationRecord = {
  id: "ws-voice-ask",
  name: "Matrices.pdf",
  filePath: "/tmp/Matrices.pdf",
  format: "pdf",
  fingerprint: FINGERPRINT,
  pageCount: 4,
  currentPage: 1,
  active: true,
  createdAt: "2026-12-13T00:00:00.000Z",
  lastOpenedAt: "2026-12-13T00:00:00.000Z",
};

const MAP: CoursePlanMap = {
  version: 1,
  fingerprint: FINGERPRINT,
  workstationId: WORKSTATION.id,
  title: "Gaussian Elimination",
  pageCount: 4,
  mappedThroughPage: 4,
  status: "ready",
  updatedAt: "2026-12-13T00:00:00.000Z",
  skippedPages: [],
  sections: [
    {
      id: "sec-1",
      title: "Row Operations",
      summary: "Elimination",
      nodes: [
        {
          id: "lesson-1",
          index: 1,
          sectionId: "sec-1",
          kind: "lesson",
          title: "Elimination Formula",
          goal: "Compute multipliers cleanly",
          pages: [1, 2],
          concepts: ["Pivot row", "Multiplier"],
          hasDiagram: false,
          estimatedMinutes: 4,
        },
      ],
    },
  ],
};

const CACHED_LESSON: GeneratedNodeContent = {
  nodeId: "lesson-1",
  kind: "lesson",
  title: "Elimination Formula",
  screens: [
    {
      id: "screen-1",
      title: "Pivot Rule",
      canvas: EMPTY_CANVAS,
      explanation: "The **pivot row** stays fixed while rows below are updated.",
      widgetScenes: {},
    },
  ],
  activities: [],
  summaryTakeaways: [],
  generatedAt: "2026-12-13T00:00:00.000Z",
};

function installMockAudioContext() {
  const stopTrack = vi.fn();
  mockOpenMic.mockResolvedValue({
    getTracks: () => [{ stop: stopTrack }],
  });

  let capturedCallback: ((ev: { inputBuffer: { getChannelData: () => Float32Array } }) => void) | null = null;
  class FakeAudioContext {
    sampleRate = 16000;
    currentTime = 0;
    state = "running";
    destination = {};
    resume = vi.fn();
    createOscillator() {
      return {
        type: "sine",
        frequency: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        connect: vi.fn(),
        start: vi.fn(),
        stop: vi.fn(),
      };
    }
    createGain() {
      return {
        gain: { setValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        connect: vi.fn(),
      };
    }
    createMediaStreamSource() {
      return { connect: vi.fn(), disconnect: vi.fn() };
    }
    createAnalyser() {
      return {
        fftSize: 256,
        frequencyBinCount: 128,
        smoothingTimeConstant: 0.72,
        connect: vi.fn(),
        disconnect: vi.fn(),
        getByteTimeDomainData: (arr: Uint8Array) => arr.fill(140),
        getByteFrequencyData: (arr: Uint8Array) => arr.fill(90),
      };
    }
    createScriptProcessor() {
      return {
        set onaudioprocess(fn: ((ev: { inputBuffer: { getChannelData: () => Float32Array } }) => void) | null) {
          capturedCallback = fn;
          if (fn) {
            fn({ inputBuffer: { getChannelData: () => new Float32Array([0.1, -0.2, 0.3, -0.1]) } });
          }
        },
        get onaudioprocess() {
          return capturedCallback;
        },
        connect: vi.fn(),
        disconnect: vi.fn(),
      };
    }
    close() {
      return Promise.resolve();
    }
  }
  vi.stubGlobal("AudioContext", FakeAudioContext);
  return { stopTrack };
}

function makeSseStream(events: Array<{ event: string; data: object }>) {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const e of events) {
        controller.enqueue(encoder.encode(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`));
      }
      controller.close();
    },
  });
}

describe("PlanMode inline questions & full-screen AI answer switch", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("swaps the bottom nav pill into the inline voice waveform pill on microphone click, answers on the full canvas, and switches back to the lesson", async () => {
    installMockAudioContext();
    mockTranscribe.mockResolvedValue("Why do we divide by the pivot?");
    const progress = createEmptyProgress(FINGERPRINT);

    const askBodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/plan/ws-voice-ask") {
          return new Response(
            JSON.stringify({ workstation: WORKSTATION, map: MAP, progress, cachedNodeIds: ["lesson-1"] }),
            { status: 200 },
          );
        }
        if (url === "/api/plan/ws-voice-ask/nodes/lesson-1") {
          return new Response(JSON.stringify({ content: CACHED_LESSON, cached: true }), { status: 200 });
        }
        if (url === "/api/plan/ws-voice-ask/ask") {
          askBodies.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
          return new Response(
            makeSseStream([
              {
                event: "tool",
                data: {
                  type: "set_canvas",
                  canvas: {
                    grid: { columns: 1, rows: 1 },
                    elements: [
                      {
                        id: "pivot-diagram",
                        kind: "ui",
                        title: "Pivot Scaling",
                        cell: { column: 1, row: 1, colSpan: 1, rowSpan: 1 },
                        content: "",
                        data: {
                          root: "c",
                          elements: {
                            c: { type: "Callout", props: { title: "Why divide?", text: "Scaling cancels the leading term." }, children: [] },
                          },
                        },
                      },
                    ],
                  },
                },
              },
              { event: "text", data: { text: "Dividing by the pivot scales the row so subtraction cancels the target entry to zero." } },
              { event: "done", data: { durationMs: 42 } },
            ]),
            { status: 200, headers: { "Content-Type": "text/event-stream" } },
          );
        }
        return new Response("{}", { status: 404 });
      }),
    );

    render(
      <PlanMode
        title={WORKSTATION.name}
        workstation={WORKSTATION}
        providerId="claude-code"
        model="sonnet"
        onClose={vi.fn()}
      />,
    );

    // Open Level 1.
    fireEvent.click(await screen.findByTestId("trail-node-1"));
    expect(await screen.findByText(/stays fixed while rows below are updated/i)).toBeTruthy();

    // Clicking the microphone swaps the bottom < | > pill in-place to the inline voice pill (NO Ask AI dialog!).
    fireEvent.click(screen.getByRole("button", { name: "Ask Synapse AI" }));
    expect(await screen.findByTestId("plan-voice-ask-pill")).toBeTruthy();
    expect(screen.getByTestId("plan-voice-waveform")).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Ask AI about this lesson" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Complete" })).toBeNull();

    // Clicking Cancel (X) restores the normal lesson nav pill.
    fireEvent.click(screen.getByRole("button", { name: "Cancel voice question" }));
    expect(screen.queryByTestId("plan-voice-ask-pill")).toBeNull();
    expect(screen.getByRole("button", { name: "Complete" })).toBeTruthy();

    // Click mascot again and click Send -> transcribes, switches full screen to AI Answer canvas + bottom strip, and shows Switch button!
    fireEvent.click(screen.getByRole("button", { name: "Ask Synapse AI" }));
    expect(await screen.findByTestId("plan-voice-ask-pill")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Send voice question" }));

    expect(await screen.findByTestId("plan-ai-answer-stage")).toBeTruthy();
    expect(await screen.findByText(/Scaling cancels the leading term/i)).toBeTruthy();
    expect(await screen.findByText(/cancels the target entry to zero/i)).toBeTruthy();
    expect(askBodies).toHaveLength(1);
    expect(askBodies[0]).toMatchObject({ question: "Why do we divide by the pivot?", via: "speech" });
    expect(askBodies[0].board).toBeTruthy();

    // Top-right Switch button flips cleanly back to the lesson (with < | > nav intact) and back to the AI answer.
    const switchToLesson = screen.getByRole("button", { name: "Switch to lesson" });
    fireEvent.click(switchToLesson);
    await waitFor(() => expect(screen.queryByTestId("plan-ai-answer-stage")).toBeNull());
    expect(screen.getByRole("button", { name: "Complete" })).toBeTruthy();

    const switchToAnswer = screen.getByRole("button", { name: "Switch to AI answer" });
    fireEvent.click(switchToAnswer);
    expect(await screen.findByTestId("plan-ai-answer-stage")).toBeTruthy();
  });

  it("supports keyboard shortcuts: ArrowRight/ArrowLeft navigate slides, Space records until release, Escape cancels, Enter sends, and ArrowUp/ArrowDown switch between AI answer and lesson", async () => {
    installMockAudioContext();
    mockTranscribe.mockResolvedValue("Explain the multiplier.");
    const progress = createEmptyProgress(FINGERPRINT);
    const twoScreenLesson: GeneratedNodeContent = {
      ...CACHED_LESSON,
      screens: [
        CACHED_LESSON.screens![0],
        {
          id: "screen-2",
          title: "Second Slide",
          canvas: EMPTY_CANVAS,
          explanation: "Slide two shows the elimination step.",
          widgetScenes: {},
        },
      ],
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/plan/ws-voice-ask") {
          return new Response(
            JSON.stringify({ workstation: WORKSTATION, map: MAP, progress, cachedNodeIds: ["lesson-1"] }),
            { status: 200 },
          );
        }
        if (url === "/api/plan/ws-voice-ask/nodes/lesson-1") {
          return new Response(JSON.stringify({ content: twoScreenLesson, cached: true }), { status: 200 });
        }
        if (url === "/api/plan/ws-voice-ask/ask") {
          return new Response(
            makeSseStream([
              { event: "text", data: { text: "The multiplier is the target entry divided by the pivot." } },
              { event: "done", data: { durationMs: 20 } },
            ]),
            { status: 200, headers: { "Content-Type": "text/event-stream" } },
          );
        }
        return new Response("{}", { status: 404 });
      }),
    );

    const addListener = vi.spyOn(window, "addEventListener");
    render(
      <PlanMode
        title={WORKSTATION.name}
        workstation={WORKSTATION}
        providerId="claude-code"
        model="sonnet"
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByTestId("trail-node-1"));
    expect(await screen.findByText(/stays fixed while rows below are updated/i)).toBeTruthy();

    // ArrowRight moves forward to slide 2; ArrowLeft moves back to slide 1.
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(await screen.findByText(/Slide two shows the elimination step/i)).toBeTruthy();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(await screen.findByText(/stays fixed while rows below are updated/i)).toBeTruthy();

    // Space opens inline voice pill; Escape cancels without leaving the lesson.
    fireEvent.keyDown(window, { key: " ", code: "Space" });
    expect(await screen.findByTestId("plan-voice-ask-pill")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByTestId("plan-voice-ask-pill")).toBeNull());
    expect(screen.getByText(/stays fixed while rows below are updated/i)).toBeTruthy();

    // Space opens again; release sends the voice question and displays the AI answer stage.
    fireEvent.keyDown(window, { key: " ", code: "Space" });
    expect(await screen.findByTestId("plan-voice-ask-pill")).toBeTruthy();
    fireEvent.keyUp(window, { key: " ", code: "Space" });
    expect(await screen.findByTestId("plan-ai-answer-stage")).toBeTruthy();
    expect(await screen.findByText(/target entry divided by the pivot/i)).toBeTruthy();

    // ArrowUp switches back to the lesson; ArrowDown switches back to the AI answer.
    fireEvent.keyDown(window, { key: "ArrowUp" });
    await waitFor(() => expect(screen.queryByTestId("plan-ai-answer-stage")).toBeNull());
    expect(screen.getByText(/stays fixed while rows below are updated/i)).toBeTruthy();

    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(await screen.findByTestId("plan-ai-answer-stage")).toBeTruthy();

    // One listener for the whole session: a listener re-added on every state change can miss a key pressed right
    // after the voice pill appears (Enter was dropped that way under load).
    expect(addListener.mock.calls.filter(([type, , capture]) => type === "keydown" && capture === true)).toHaveLength(1);
  });

  it("switches between the answer and the lesson with ArrowUp while the answer is still streaming", async () => {
    installMockAudioContext();
    mockTranscribe.mockResolvedValue("Explain the multiplier.");
    const progress = createEmptyProgress(FINGERPRINT);
    const encoder = new TextEncoder();
    // The answer sends its first words and then stays open, as a slow model does.
    const openStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(`event: text\ndata: ${JSON.stringify({ text: "The multiplier is the target entry divided by the pivot." })}\n\n`));
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/plan/ws-voice-ask") {
          return new Response(JSON.stringify({ workstation: WORKSTATION, map: MAP, progress, cachedNodeIds: ["lesson-1"] }), { status: 200 });
        }
        if (url === "/api/plan/ws-voice-ask/nodes/lesson-1") {
          return new Response(JSON.stringify({ content: CACHED_LESSON, cached: true }), { status: 200 });
        }
        if (url === "/api/plan/ws-voice-ask/ask") {
          return new Response(openStream, { status: 200, headers: { "Content-Type": "text/event-stream" } });
        }
        return new Response("{}", { status: 404 });
      }),
    );

    render(<PlanMode title={WORKSTATION.name} workstation={WORKSTATION} providerId="claude-code" model="sonnet" onClose={vi.fn()} />);
    fireEvent.click(await screen.findByTestId("trail-node-1"));
    expect(await screen.findByText(/stays fixed while rows below are updated/i)).toBeTruthy();

    fireEvent.keyDown(window, { key: " ", code: "Space" });
    expect(await screen.findByTestId("plan-voice-ask-pill")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Enter" });
    expect(await screen.findByText(/target entry divided by the pivot/i)).toBeTruthy();

    fireEvent.keyDown(window, { key: "ArrowUp" });
    await waitFor(() => expect(screen.queryByTestId("plan-ai-answer-stage")).toBeNull());
    fireEvent.keyDown(window, { key: "ArrowDown" });
    expect(await screen.findByTestId("plan-ai-answer-stage")).toBeTruthy();
  });
});

describe("Plan lesson controls", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  async function openLesson() {
    const questions: unknown[] = [];
    const speech: { input: string; voice: string; engine: string; signal: AbortSignal }[] = [];
    const lesson = { ...CACHED_LESSON, screens: [
      CACHED_LESSON.screens![0],
      { ...CACHED_LESSON.screens![0], id: "second", explanation: "Now subtract." },
    ] };
    vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
      if (url.endsWith("/v1/audio/speech")) {
        speech.push({ ...JSON.parse(String(options?.body)), signal: options?.signal });
        return new Promise<Response>((_, reject) => options?.signal?.addEventListener("abort", () => reject(new Error("stopped"))));
      }
      if (url.endsWith("/ask")) {
        questions.push(JSON.parse(String(options?.body)));
        return new Response(makeSseStream([
          { event: "tool", data: { type: "set_canvas", canvas: { grid: { columns: 1, rows: 1 }, elements: [
            { id: "answer", kind: "widget", title: "Working", cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 },
              content: '<div data-scene="1+" data-scene-note="First operation">A</div><div data-scene="2+" data-scene-note="Second operation">B</div>' },
          ] } } },
          { event: "text", data: { text: "General explanation." } },
          { event: "done", data: { durationMs: 20 } },
        ]));
      }
      return Response.json(url.endsWith("/lesson-1") ? { content: lesson, cached: true } :
        { workstation: WORKSTATION, map: MAP, progress: createEmptyProgress(FINGERPRINT), cachedNodeIds: ["lesson-1"] });
    }));
    render(<PlanMode workstation={WORKSTATION} providerId="claude-code" model="sonnet" voice="af_heart" speechEngine="kokoro-chunked" onClose={vi.fn()} />);
    fireEvent.click(await screen.findByTestId("trail-node-1"));
    await screen.findByText(/stays fixed while rows below are updated/i);
    return { questions, speech };
  }

  it("types into the same grounded answer canvas, keeps Space for typing and pairs scene notes with navigation", async () => {
    mockOpenMic.mockClear();
    const { questions } = await openLesson();
    fireEvent.click(screen.getByRole("button", { name: "Type a message" }));
    const input = screen.getByRole("textbox", { name: "Message to tutor" });
    fireEvent.keyDown(input, { key: " ", code: "Space" });
    expect(mockOpenMic).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: "  Why divide?  " } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    expect(await screen.findByText("First operation")).toBeTruthy();
    expect(questions).toEqual([expect.objectContaining({
      question: "Why divide?", via: "keyboard", lessonContext: expect.stringContaining("pivot row"),
    })]);
    fireEvent.click(screen.getByRole("button", { name: "Next scene" }));
    expect(await screen.findByText("Second operation")).toBeTruthy();
  });

  it("reads the visible step with the chosen voice, stops on navigation and stops on mute", async () => {
    installMockAudioContext();
    const { speech } = await openLesson();
    expect(speech).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "Read steps aloud" }));
    await waitFor(() => expect(speech).toHaveLength(1));
    expect(speech[0]).toMatchObject({ input: "The pivot row stays fixed while rows below are updated.", engine: "kokoro-chunked", voice: "af_heart" });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(speech[1]?.input).toBe("Now subtract."));
    expect(speech[0].signal.aborted).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Stop narration" }));
    expect(speech[1].signal.aborted).toBe(true);
  });

  it("asks when Space is held after clicking Next, instead of pressing Next again or scrolling the page", async () => {
    installMockAudioContext();
    mockOpenMic.mockClear();
    mockTranscribe.mockResolvedValue("Why subtract?");
    await openLesson();
    const next = screen.getByRole("button", { name: "Next" });
    fireEvent.pointerDown(next);
    fireEvent.click(next);
    next.focus();
    // A keydown that is not prevented would press the focused button on release.
    expect(fireEvent.keyDown(next, { key: " ", code: "Space" })).toBe(false);
    expect(await screen.findByTestId("plan-voice-ask-pill")).toBeTruthy();
    expect(mockOpenMic).toHaveBeenCalledOnce();
    expect(fireEvent.keyDown(window, { key: " ", code: "Space", repeat: true })).toBe(false);
    expect(fireEvent.keyUp(window, { key: " ", code: "Space" })).toBe(false);
    expect(await screen.findByTestId("plan-ai-answer-stage")).toBeTruthy();
  });

  it("stops a pending transcription when the learner leaves the lesson", async () => {
    installMockAudioContext();
    mockTranscribe.mockClear().mockImplementationOnce(() => new Promise(() => {}));
    await openLesson();
    fireEvent.keyDown(window, { key: " ", code: "Space" });
    await screen.findByRole("button", { name: "Send voice question" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    fireEvent.keyUp(window, { key: " ", code: "Space" });
    await waitFor(() => expect(mockTranscribe).toHaveBeenCalledOnce());
    const { signal } = mockTranscribe.mock.calls[0][1];
    expect(signal.aborted).toBe(false);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(signal.aborted).toBe(true);
  });

  it("lets Space press a control reached with Tab", async () => {
    mockOpenMic.mockClear();
    await openLesson();
    fireEvent.keyDown(window, { key: "Tab" });
    const next = screen.getByRole("button", { name: "Next" });
    expect(fireEvent.keyDown(next, { key: " ", code: "Space" })).toBe(true);
    expect(mockOpenMic).not.toHaveBeenCalled();
    expect(screen.queryByTestId("plan-voice-ask-pill")).toBeNull();
  });

  it("still answers when Send is clicked while Space is held", async () => {
    installMockAudioContext();
    mockTranscribe.mockResolvedValue("Why divide?");
    const { questions } = await openLesson();
    fireEvent.keyDown(window, { key: " ", code: "Space" });
    const send = await screen.findByRole("button", { name: "Send voice question" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    fireEvent.click(send);
    fireEvent.keyUp(window, { key: " ", code: "Space" });
    await waitFor(() => expect(questions).toEqual([expect.objectContaining({ question: "Why divide?" })]));
    expect(await screen.findByTestId("plan-ai-answer-stage")).toBeTruthy();
    expect(screen.queryByTestId("plan-voice-ask-pill")).toBeNull();
  });

  it("keeps the answer text when the only scene carries a note", () => {
    const canvas = { grid: { columns: 1, rows: 1 }, elements: [
      { id: "answer", kind: "widget" as const, title: "Working", cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 },
        content: '<div data-scene="1" data-scene-note="Only part">A</div>' },
    ] };
    const answer = createValueStore<Parameters<typeof PlanAiAnswerStage>[0]["answer"] extends ValueStore<infer T> ? T : never>({ text: "The whole answer.", canvas: canvas as CanvasState });
    render(<PlanAiAnswerStage stageRef={{ current: null }} answer={answer} streaming={false} onBack={vi.fn()} />);
    expect(screen.getByText("The whole answer.")).toBeTruthy();
    expect(screen.queryByText("Only part")).toBeNull();
  });

  it("discards the microphone when Space is released before permission arrives", async () => {
    const { questions } = await openLesson();
    const pending = Promise.withResolvers<MediaStream>();
    mockOpenMic.mockReturnValueOnce(pending.promise);
    fireEvent.keyDown(window, { key: " ", code: "Space" });
    fireEvent.keyUp(window, { key: " ", code: "Space" });
    const stop = vi.fn();
    pending.resolve({ getTracks: () => [{ stop }] } as unknown as MediaStream);
    await waitFor(() => expect(stop).toHaveBeenCalledOnce());
    expect(screen.queryByTestId("plan-voice-ask-pill")).toBeNull();
    expect(questions).toEqual([]);
  });
});
