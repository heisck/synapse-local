// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PlanBoardRunner } from "@/components/plan/plan-board-runner";
import { PlanControlsContext } from "@/components/plan/plan-lesson-controls";
import type { GeneratedNodeContent, PlanTrailNode } from "@/lib/plan/plan-types";

const NODE: PlanTrailNode = {
  id: "node-2",
  index: 2,
  sectionId: "sec-1",
  kind: "illustration",
  title: "Recording the Owner's Cash Investment",
  goal: "See how debit and credit balance",
  pages: [3, 4],
  concepts: ["Cash", "Capital"],
  hasDiagram: true,
  estimatedMinutes: 4,
};

function sseStream(events: Array<{ event: string; data: unknown }>): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  const payload = events.map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`).join("");
  return new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(payload));
      controller.close();
    },
  });
}

describe("PlanBoardRunner (live measured CanvasBoard loop)", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("streams put_elements, replies to inspect_scene measurements, saves, and lets the reader step through scenes & screens", async () => {
    const savedContent: GeneratedNodeContent = {
      nodeId: "node-2",
      kind: "illustration",
      title: NODE.title,
      screens: [
        {
          id: "screen-1",
          title: "Balance Scale",
          canvas: {
            grid: { columns: 1, rows: 1 },
            elements: [
              {
                id: "scale",
                kind: "widget",
                title: "Balance Scale",
                content: `<div data-scene="1" data-scene-note="Both sides start empty.">Empty</div><div data-scene="2" data-scene-note="Cash and Capital rise together.">+$1000</div>`,
                cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 },
              },
            ],
          },
          explanation: "Every transaction balances two accounts.",
          widgetScenes: { scale: 2 },
        },
        {
          id: "screen-2",
          title: "Journal Entry",
          canvas: {
            grid: { columns: 1, rows: 1 },
            elements: [
              {
                id: "entry",
                kind: "text",
                title: "Journal Entry",
                content: "Dr Cash $1,000 / Cr Capital $1,000",
                cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 },
              },
            ],
          },
          explanation: "Debit records where the money landed; credit records where it came from.",
          widgetScenes: {},
        },
      ],
      activities: [],
      summaryTakeaways: [],
      generatedAt: "2026-12-12T00:00:00.000Z",
    };

    const scenePosts: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url === "/api/plan/ws-1/nodes/node-2/stream") {
          return new Response(
            sseStream([
              { event: "tool", data: { type: "set_canvas", canvas: savedContent.screens![0].canvas } },
              { event: "tool", data: { type: "inspect_scene", requestId: "req-1" } },
              { event: "text", data: { text: "Every transaction balances two accounts." } },
              { event: "saved", data: { content: savedContent, cached: false } },
              { event: "done", data: { screens: 2 } },
            ]),
            { status: 200, headers: { "Content-Type": "text/event-stream" } },
          );
        }
        if (url === "/api/workspace/scene") {
          scenePosts.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
          return Response.json({ ok: true });
        }
        return new Response("{}", { status: 404 });
      }),
    );

    const onSaved = vi.fn();
    const onComplete = vi.fn();

    render(
      <PlanBoardRunner
        workstationId="ws-1"
        node={NODE}
        providerId="claude-code"
        model="sonnet"
        onBack={vi.fn()}
        onSaved={onSaved}
        onComplete={onComplete}
      />,
    );

    // Live measurement round-trip MUST post back to /api/workspace/scene!
    await waitFor(() => expect(scenePosts).toHaveLength(1), { timeout: 3_000 });
    expect(scenePosts[0].requestId).toBe("req-1");
    expect(onSaved).toHaveBeenCalledWith(savedContent);

    // Scene 1 note shows first, and split Next button advances to Scene 2!
    expect(await screen.findByText("Both sides start empty.")).toBeTruthy();
    expect(screen.getByTestId("plan-step-dots")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Cash and Capital rise together.")).toBeTruthy();

    // Next advances to Screen 2, then Complete finishes the level!
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText(/Debit records where the money landed/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Complete" }));
    expect(onComplete).toHaveBeenCalledTimes(1);
    // No score on a board level: the server gives the tier's standard XP instead of 0.
    expect(onComplete.mock.calls[0][0]).not.toHaveProperty("xpEarned");
  });

  it("keeps asking and typing while the lesson is still building", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream(), { headers: { "Content-Type": "text/event-stream" } })));
    const controls = { narrating: false, toggleNarration: vi.fn(), speak: vi.fn(), type: vi.fn(), onError: vi.fn() };
    render(
      <PlanControlsContext value={controls}>
        <PlanBoardRunner workstationId="ws-1" node={NODE} providerId="claude-code" model="sonnet" onBack={vi.fn()} onSaved={vi.fn()} onComplete={vi.fn()} />
      </PlanControlsContext>,
    );
    fireEvent.click(await screen.findByRole("button", { name: "Ask Synapse AI" }));
    expect(controls.speak).toHaveBeenCalledOnce();
    expect(screen.getByRole("button", { name: "Type a message" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
  });

  it("stops the spinner with an error when the level stream ends without saving", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(sseStream([{ event: "text", data: { text: "Starting…" } }]), {
          status: 200,
          headers: { "Content-Type": "text/event-stream" },
        }),
      ),
    );

    render(
      <PlanBoardRunner workstationId="ws-1" node={NODE} providerId="claude-code" model="sonnet" onBack={vi.fn()} onSaved={vi.fn()} onComplete={vi.fn()} />,
    );

    expect(await screen.findByText(/stopped building before it finished/)).toBeTruthy();
  });
});
