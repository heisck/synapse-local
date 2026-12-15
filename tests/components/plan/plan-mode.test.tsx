// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PlanMode } from "@/components/plan/plan-mode";
import { evaluateNumericAnswer } from "@/components/plan/plan-activity-card";
import { createEmptyProgress, type CoursePlanMap, type GeneratedNodeContent } from "@/lib/plan/plan-types";
import { EMPTY_CANVAS } from "@/lib/workspace/canvas-state";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";

const FINGERPRINT = "e".repeat(64);

const WORKSTATION: WorkstationRecord = {
  id: "ws-1",
  name: "Algorithms.pptx",
  filePath: "/tmp/Algorithms.pptx",
  format: "pptx",
  fingerprint: FINGERPRINT,
  pageCount: 6,
  currentPage: 1,
  active: true,
  createdAt: "2026-12-12T00:00:00.000Z",
  lastOpenedAt: "2026-12-12T00:00:00.000Z",
};

const SAVED_MAP: CoursePlanMap = {
  version: 1,
  fingerprint: FINGERPRINT,
  workstationId: WORKSTATION.id,
  title: "Algorithms Trail",
  pageCount: 6,
  mappedThroughPage: 6,
  status: "ready",
  updatedAt: "2026-12-12T00:00:00.000Z",
  skippedPages: [{ page: 1, reason: "Cover" }],
  sections: [
    {
      id: "sec-1",
      title: "Foundations",
      summary: "Sorting & complexity",
      nodes: [
        {
          id: "node-1",
          index: 1,
          sectionId: "sec-1",
          kind: "lesson",
          title: "Binary Search",
          goal: "Halve the search space each step",
          pages: [2, 3],
          concepts: ["Binary Search", "Logarithm"],
          hasDiagram: false,
          estimatedMinutes: 4,
        },
        {
          id: "node-2",
          index: 2,
          sectionId: "sec-1",
          kind: "exam",
          title: "Foundations — Section Exam",
          goal: "Section mastery check",
          pages: [2, 3, 4, 5, 6],
          concepts: ["Binary Search"],
          hasDiagram: false,
          estimatedMinutes: 8,
          milestone: true,
        },
      ],
    },
  ],
};

const NODE_CONTENT: GeneratedNodeContent = {
  nodeId: "node-1",
  kind: "lesson",
  title: "Binary Search",
  activities: [
    {
      id: "q-num",
      type: "numeric-fill",
      concept: "Binary Search",
      prompt: "How many comparisons at most for 8 sorted elements (log2(8))?",
      answer: 3,
      formatExample: "3",
      formatHint: "Numbers only, no commas.",
      explanation: "8 -> 4 -> 2 -> 1 takes 3 halvings.",
    },
  ],
  summaryTakeaways: ["Requires sorted input."],
  generatedAt: "2026-12-12T00:00:00.000Z",
};

describe("PlanMode UI & deterministic evaluators", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("evaluates numeric fill-in strictly", () => {
    expect(
      evaluateNumericAnswer("3.14", {
        id: "n1", type: "numeric-fill", concept: "Pi", prompt: "Pi?", answer: 3.14, tolerance: 0.01,
        formatExample: "3.14", formatHint: "Numbers only", explanation: "",
      }),
    ).toBe(true);
    expect(
      evaluateNumericAnswer("three", {
        id: "n2", type: "numeric-fill", concept: "Pi", prompt: "Pi?", answer: 3,
        formatExample: "3", formatHint: "Numbers only", explanation: "",
      }),
    ).toBe(false);
  });

  it("renders the winding trail, runs a saved level's numeric check, shows where the finished level leaves the course, and opens Ask AI", async () => {
    const progress = createEmptyProgress(FINGERPRINT);
    const updatedProgress = {
      ...progress,
      xp: 45,
      streak: 1,
      completedNodes: {
        "node-1": { completedAt: "2026-12-12T00:00:00.000Z", stars: 3 as const, scorePercent: 100, xpEarned: 45, missedConcepts: [] },
      },
    };

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/plan/ws-1") {
          return new Response(JSON.stringify({ workstation: WORKSTATION, map: SAVED_MAP, progress, cachedNodeIds: ["node-1"] }), { status: 200 });
        }
        if (url === "/api/plan/ws-1/nodes/node-1") {
          return new Response(JSON.stringify({ content: NODE_CONTENT, cached: true }), { status: 200 });
        }
        if (url === "/api/plan/ws-1/nodes/node-2") {
          return new Response(JSON.stringify({ content: { ...NODE_CONTENT, nodeId: "node-2" }, cached: false }), { status: 200 });
        }
        if (url === "/api/plan/ws-1/progress") {
          return new Response(JSON.stringify({ progress: updatedProgress }), { status: 200 });
        }
        return new Response("{}", { status: 404 });
      }),
    );

    const onOpenNavigation = vi.fn();
    render(
      <PlanMode
        title={WORKSTATION.name}
        workstation={WORKSTATION}
        providerId="claude-code"
        model="sonnet"
        onOpenNavigation={onOpenNavigation}
        onClose={vi.fn()}
      />,
    );

    // Winding trail loads immediately from disk cache with zero header/XP/streak chrome.
    expect(await screen.findByTestId("trail-node-1")).toBeTruthy();
    expect(screen.getByTestId("trail-node-2")).toBeTruthy();
    expect(screen.queryByText(/XP/)).toBeNull();
    expect(screen.queryByText(/streak/i)).toBeNull();

    // On the trail, clicking the mascot head opens the workstations nav menu (just like Voice Mode).
    fireEvent.click(screen.getByRole("button", { name: "Open workstations" }));
    expect(onOpenNavigation).toHaveBeenCalledTimes(1);

    // Enter Level 1 (Binary Search).
    fireEvent.click(screen.getByTestId("trail-node-1"));
    const numInput = await screen.findByLabelText("Numeric answer");
    // Mascot head is present inside the lesson with no Ask AI drawer dialog.
    expect(screen.getByRole("button", { name: "Ask Synapse AI" })).toBeTruthy();
    expect(screen.queryByRole("dialog", { name: "Ask AI about this lesson" })).toBeNull();

    fireEvent.change(numInput, { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Correct")).toBeTruthy();

    // A correct last answer finishes the level: the progress screen says where that leaves the course.
    const finished = await screen.findByRole("dialog", { name: "Level 1 done" }, { timeout: 2500 });
    expect(finished.textContent).toContain("1 of 2 levels");
    expect(within(finished).getByLabelText("Course progress").textContent).toContain("Foundations");
    expect(within(finished).getByRole("button", { name: "Next: Foundations — Section Exam" })).toBeTruthy();

    // Back to the trail, which now shows Level 1's 3 stars.
    fireEvent.click(within(finished).getByRole("button", { name: "Back to trail" }));
    await waitFor(() => expect(screen.getByLabelText(/completed with 3 stars/i)).toBeTruthy());
  });

  it("keeps a save that returns after the learner left the level, without opening its progress screen", async () => {
    const progress = createEmptyProgress(FINGERPRINT);
    const updatedProgress = {
      ...progress,
      completedNodes: {
        "node-1": { completedAt: "2026-12-12T00:00:00.000Z", stars: 3 as const, scorePercent: 100, xpEarned: 45, missedConcepts: [] },
      },
    };
    let finishSave: (res: Response) => void = () => {};
    let saveStarted = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url === "/api/plan/ws-1") {
          return new Response(JSON.stringify({ workstation: WORKSTATION, map: SAVED_MAP, progress, cachedNodeIds: ["node-1"] }), { status: 200 });
        }
        if (url === "/api/plan/ws-1/nodes/node-1") {
          return new Response(JSON.stringify({ content: NODE_CONTENT, cached: true }), { status: 200 });
        }
        if (url === "/api/plan/ws-1/progress") {
          saveStarted = true;
          return new Promise<Response>((resolve) => {
            finishSave = resolve;
          });
        }
        return new Response("{}", { status: 404 });
      }),
    );
    render(
      <PlanMode title={WORKSTATION.name} workstation={WORKSTATION} providerId="claude-code" model="sonnet" onOpenNavigation={vi.fn()} onClose={vi.fn()} />,
    );

    fireEvent.click(await screen.findByTestId("trail-node-1"));
    fireEvent.change(await screen.findByLabelText("Numeric answer"), { target: { value: "3" } });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() => expect(saveStarted).toBe(true), { timeout: 2500 });

    fireEvent.click(screen.getByRole("button", { name: "Back to trail" }));
    await screen.findByTestId("trail-node-2");
    finishSave(new Response(JSON.stringify({ progress: updatedProgress }), { status: 200 }));

    await waitFor(() => expect(screen.getByLabelText(/completed with 3 stars/i)).toBeTruthy());
    expect(screen.queryByRole("dialog", { name: "Level 1 done" })).toBeNull();
  });

  it("regenerates a single exam node with force:true and transitions a recap board into its cumulative mastery exam", async () => {
    const progress = createEmptyProgress(FINGERPRINT);
    const mapWithRecap: CoursePlanMap = {
      ...SAVED_MAP,
      sections: [
        {
          ...SAVED_MAP.sections[0],
          nodes: [
            SAVED_MAP.sections[0].nodes[1],
            {
              id: "node-recap",
              index: 3,
              sectionId: "sec-1",
              kind: "recap",
              title: "Final Course Recap",
              goal: "Connect everything",
              pages: [2, 3],
              concepts: ["Binary Search"],
              hasDiagram: false,
              estimatedMinutes: 6,
              milestone: true,
            },
          ],
        },
      ],
    };

    const examV1: GeneratedNodeContent = {
      ...NODE_CONTENT,
      nodeId: "node-2",
      kind: "exam",
      activities: [
        {
          id: "ex-1",
          type: "true-false",
          concept: "Binary Search",
          statement: "Initial exam question?",
          answer: true,
          explanation: "Initial.",
        },
      ],
    };
    const examV2: GeneratedNodeContent = {
      ...examV1,
      activities: [
        {
          id: "ex-2",
          type: "true-false",
          concept: "Binary Search",
          statement: "Fresh regenerated question?",
          answer: false,
          explanation: "Fresh.",
        },
      ],
    };
    const recapCachedBoards: GeneratedNodeContent = {
      nodeId: "node-recap",
      kind: "recap",
      title: "Final Course Recap",
      screens: [
        {
          id: "recap-screen-1",
          title: "Overview",
          canvas: EMPTY_CANVAS,
          explanation: "Binary search connects sorted arrays and logarithmic bounds.",
          widgetScenes: {},
        },
      ],
      activities: [],
      summaryTakeaways: [],
      generatedAt: "2026-12-12T00:00:00.000Z",
    };

    const seenBodies: Array<{ url: string; body?: Record<string, unknown> }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
        seenBodies.push({ url, body });
        if (url === "/api/plan/ws-1") {
          return new Response(
            JSON.stringify({ workstation: WORKSTATION, map: mapWithRecap, progress, cachedNodeIds: ["node-2", "node-recap"] }),
            { status: 200 },
          );
        }
        if (url === "/api/plan/ws-1/nodes/node-2") {
          return new Response(JSON.stringify({ content: body?.force ? examV2 : examV1, cached: !body?.force }), { status: 200 });
        }
        if (url === "/api/plan/ws-1/nodes/node-recap") {
          if (body?.ensureActivities) {
            return new Response(
              JSON.stringify({
                content: {
                  ...recapCachedBoards,
                  activities: [
                    {
                      id: "recap-q1",
                      type: "true-false",
                      concept: "Binary Search",
                      statement: "Final mastery exam check?",
                      answer: true,
                      explanation: "Mastery checked.",
                    },
                  ],
                },
                cached: false,
              }),
              { status: 200 },
            );
          }
          return new Response(JSON.stringify({ content: recapCachedBoards, cached: true }), { status: 200 });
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

    // Open exam node -> click Regenerate quiz -> calls POST with force: true and renders fresh question.
    fireEvent.click(await screen.findByTestId("trail-node-2"));
    expect(await screen.findByText("Initial exam question?")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Regenerate quiz" }));
    expect(await screen.findByText("Fresh regenerated question?")).toBeTruthy();
    expect(seenBodies.some((r) => r.url === "/api/plan/ws-1/nodes/node-2" && r.body?.force === true)).toBe(true);

    // Return to trail -> open Recap node -> finishes recap board via "Start Final Exam" -> loads mastery exam with ensureActivities: true!
    fireEvent.click(screen.getByRole("button", { name: "Back to trail" }));
    fireEvent.click(await screen.findByTestId("trail-node-3"));
    const startFinalBtn = await screen.findByRole("button", { name: "Start Final Exam" });
    fireEvent.click(startFinalBtn);
    expect(await screen.findByText("Final mastery exam check?")).toBeTruthy();
    expect(seenBodies.some((r) => r.url === "/api/plan/ws-1/nodes/node-recap" && r.body?.ensureActivities === true)).toBe(true);
  });

  /** Answers the saved-plan load with this map and records every request. */
  function stubPlanServer(map: CoursePlanMap, deleteStatus = 200) {
    const calls: Array<{ url: string; method: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        calls.push({ url, method: init?.method ?? "GET" });
        if (url === "/api/plan/ws-1" && (init?.method ?? "GET") === "GET") {
          return new Response(JSON.stringify({ map, progress: createEmptyProgress(FINGERPRINT), cachedNodeIds: [] }), { status: 200 });
        }
        if (url === "/api/plan/ws-1") return new Response("{}", { status: deleteStatus });
        if (url === "/api/plan/ws-1/build") {
          return new Response(`event: done\ndata: ${JSON.stringify({ map: SAVED_MAP })}\n\n`, { status: 200 });
        }
        return new Response("{}", { status: 404 });
      }),
    );
    return calls;
  }

  it("keeps the trail open and starts no build when the provider or model changes", async () => {
    const calls = stubPlanServer(SAVED_MAP);
    const props = { title: WORKSTATION.name, workstation: WORKSTATION, onClose: vi.fn() };
    const view = render(<PlanMode {...props} providerId="claude-code" model="sonnet" />);
    expect(await screen.findByText("Binary Search")).toBeTruthy();

    view.rerender(<PlanMode {...props} providerId="codex" model="gpt-5" />);
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(calls.filter((c) => c.url === "/api/plan/ws-1")).toHaveLength(1);
    expect(calls.some((c) => c.url.endsWith("/build"))).toBe(false);
  });

  it("carries on an unfinished build when the saved trail is still building", async () => {
    const calls = stubPlanServer({ ...SAVED_MAP, status: "building", mappedThroughPage: 3 });
    render(<PlanMode title={WORKSTATION.name} workstation={WORKSTATION} providerId="claude-code" model="sonnet" onClose={vi.fn()} />);

    await waitFor(() => expect(calls.some((c) => c.url === "/api/plan/ws-1/build")).toBe(true));
  });

  it("asks before Rebuild deletes progress, and keeps the trail when the delete fails", async () => {
    const calls = stubPlanServer(SAVED_MAP, 500);
    const slot = document.createElement("div");
    document.body.appendChild(slot);
    render(<PlanMode title={WORKSTATION.name} workstation={WORKSTATION} providerId="claude-code" model="sonnet" navigationSlot={slot} onClose={vi.fn()} />);
    const rebuild = await screen.findByRole("button", { name: /Rebuild trail/ });

    const confirm = vi.spyOn(window, "confirm").mockReturnValueOnce(false);
    fireEvent.click(rebuild);
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);

    confirm.mockReturnValueOnce(true);
    vi.spyOn(console, "error").mockImplementation(() => {});
    fireEvent.click(rebuild);
    expect(await screen.findByText(/Could not delete the old trail/)).toBeTruthy();
    expect(screen.getByText("Binary Search")).toBeTruthy();
    expect(calls.some((c) => c.url.endsWith("/build"))).toBe(false);
    slot.remove();
  });
});
