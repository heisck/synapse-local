// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PlanControlsContext } from "@/components/plan/plan-lesson-controls";
import { CORRECT_AUTO_ADVANCE_MS, PlanLessonRunner } from "@/components/plan/plan-lesson-runner";
import type { GeneratedNodeContent, PlanTrailNode } from "@/lib/plan/plan-types";

const PRACTICE_NODE: PlanTrailNode = {
  id: "node-practice",
  index: 1,
  sectionId: "sec-1",
  kind: "activity",
  title: "Quick Check",
  goal: "Check understanding",
  pages: [1],
  concepts: ["Binary Search", "Sorting", "Matching"],
  hasDiagram: false,
  estimatedMinutes: 3,
};

const PRACTICE_CONTENT: GeneratedNodeContent = {
  nodeId: "node-practice",
  kind: "activity",
  title: "Quick Check",
  activities: [
    {
      id: "q1",
      type: "mcq",
      concept: "Binary Search",
      prompt: "Which complexity describes binary search?",
      options: ["O(log n)", "O(n^2)"],
      correctIndex: 0,
      explanation: "Binary search halves the array on every step.",
    },
    {
      id: "q2",
      type: "true-false",
      concept: "Sorting",
      statement: "Binary search requires a sorted list.",
      answer: true,
      explanation: "Without ordering, comparing against the midpoint tells you nothing.",
    },
    {
      id: "q3",
      type: "matching",
      concept: "Matching",
      prompt: "Match each term:",
      pairs: [
        { left: "Midpoint", right: "Center index" },
        { left: "Bounds", right: "Low and high" },
      ],
      explanation: "Midpoint splits the low and high bounds.",
    },
  ],
  summaryTakeaways: [],
  generatedAt: "2026-12-12T00:00:00.000Z",
};

describe("PlanLessonRunner quiz flow", () => {
  afterEach(() => {
    vi.useRealTimers();
    cleanup();
  });

  it("keeps asking and typing on the score summary, where there is no step to move to", () => {
    const controls = { narrating: false, toggleNarration: vi.fn(), speak: vi.fn(), type: vi.fn(), onError: vi.fn() };
    render(
      <PlanControlsContext value={controls}>
        <PlanLessonRunner node={PRACTICE_NODE} content={{ ...PRACTICE_CONTENT, activities: [] }} onBack={vi.fn()} onComplete={vi.fn()} />
      </PlanControlsContext>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Ask Synapse AI" }));
    fireEvent.click(screen.getByRole("button", { name: "Type a message" }));
    expect(controls.speak).toHaveBeenCalledOnce();
    expect(controls.type).toHaveBeenCalledOnce();
  });

  it("auto-advances on correct answers, flips on wrong answers with a Next question button, supports Previous, and hides the summary mistakes list", () => {
    vi.useFakeTimers();
    const onComplete = vi.fn();

    render(
      <PlanLessonRunner
        node={PRACTICE_NODE}
        content={PRACTICE_CONTENT}
        onBack={vi.fn()}
        onComplete={onComplete}
      />,
    );

    // Question 1: Previous is disabled, Next is disabled until answered, and no Check buttons exist.
    expect(screen.getByText("Question 1 of 3")).toBeTruthy();
    expect((screen.getByRole("button", { name: "Previous question" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Next" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("button", { name: /check/i })).toBeNull();

    // Answer Q1 correctly -> flashes green Correct, no explanation shown, auto-advances after delay.
    fireEvent.click(screen.getByRole("button", { name: /O\(log n\)/ }));
    expect(screen.getByText("Correct")).toBeTruthy();
    expect(screen.queryByText(/halves the array/i)).toBeNull();

    act(() => {
      vi.advanceTimersByTime(CORRECT_AUTO_ADVANCE_MS);
    });

    // Now on Question 2!
    expect(screen.getByText("Question 2 of 3")).toBeTruthy();

    // Clicking Previous goes back to Q1 (already answered right) and does NOT auto-advance again.
    fireEvent.click(screen.getByRole("button", { name: "Previous question" }));
    expect(screen.getByText("Question 1 of 3")).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(CORRECT_AUTO_ADVANCE_MS * 2);
    });
    expect(screen.getByText("Question 1 of 3")).toBeTruthy();

    // Click Next to return to Question 2.
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText("Question 2 of 3")).toBeTruthy();

    // Answer Q2 wrongly -> card flips in place, does NOT auto-advance, Next button becomes "Next question".
    fireEvent.click(screen.getByRole("button", { name: "False" }));
    expect(document.querySelector("[data-flipped='true']")).toBeTruthy();
    expect(screen.getByText("Your answer")).toBeTruthy();
    expect(screen.getByText("Correct answer")).toBeTruthy();
    expect(screen.getByText(/Without ordering/i)).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(CORRECT_AUTO_ADVANCE_MS * 3);
    });
    expect(screen.getByText("Question 2 of 3")).toBeTruthy();

    const nextQuestionBtn = screen.getByRole("button", { name: "Next question" });
    fireEvent.click(nextQuestionBtn);

    // Question 3: Matching auto-submits on the last pair (no Check button).
    expect(screen.getByText("Question 3 of 3")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /check/i })).toBeNull();

    // Match both correctly -> auto-advances into summary!
    fireEvent.click(screen.getByRole("button", { name: "Center index" }));
    fireEvent.click(screen.getByRole("button", { name: "Low and high" }));
    expect(screen.getByText("Correct")).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(CORRECT_AUTO_ADVANCE_MS);
    });

    // Summary shows score, Concepts Understood, Requiring Revision, and action buttons — NO "Mistakes to Review" section.
    expect(screen.getByText("Practice Summary")).toBeTruthy();
    expect(screen.getByText("2 / 3 (67%)")).toBeTruthy();
    expect(screen.getByText("Concepts Understood")).toBeTruthy();
    expect(screen.getByText("Requiring Revision")).toBeTruthy();
    expect(screen.queryByText(/Mistakes to Review/i)).toBeNull();
    expect(screen.queryByText(/Without ordering/i)).toBeNull();

    expect(screen.getByRole("button", { name: /Retry missed \(1\)/i })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Retake assessment/i })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Proceed" }));
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith(
      expect.objectContaining({
        nodeId: "node-practice",
        scorePercent: 67,
        missedConcepts: ["Sorting"],
      }),
    );
  });

  it("renders a side-by-side visual pane for visual-backed questions and invokes onRegenerate", () => {
    const onRegenerate = vi.fn();
    const contentWithVisual: GeneratedNodeContent = {
      ...PRACTICE_CONTENT,
      activities: [
        {
          id: "q-vis",
          type: "mcq",
          concept: "Binary Search",
          prompt: "Based on the table on the left, which step cuts the range in half?",
          options: ["Step 1", "Step 2"],
          correctIndex: 0,
          visual: {
            kind: "ui",
            spec: {
              root: "tbl",
              elements: {
                tbl: {
                  type: "Table",
                  props: { columns: ["Step", "Action"], rows: [["1", "Compare midpoint"], ["2", "Return value"]] },
                  children: [],
                },
              },
            },
          },
          explanation: "Step 1 compares against the midpoint.",
        },
      ],
    };

    render(
      <PlanLessonRunner
        node={PRACTICE_NODE}
        content={contentWithVisual}
        onBack={vi.fn()}
        onComplete={vi.fn()}
        onRegenerate={onRegenerate}
      />,
    );

    const visualPane = screen.getByTestId("activity-visual-pane");
    expect(visualPane.textContent).toContain("Compare midpoint");
    fireEvent.click(screen.getByRole("button", { name: "Regenerate quiz" }));
    expect(onRegenerate).toHaveBeenCalledTimes(1);
  });

  it("navigates quiz questions with ArrowRight and ArrowLeft matching the nav pill buttons", () => {
    render(
      <PlanLessonRunner
        node={PRACTICE_NODE}
        content={PRACTICE_CONTENT}
        onBack={vi.fn()}
        onComplete={vi.fn()}
      />,
    );

    // Answer Q1 wrongly so it stays on Q1 with Next enabled.
    fireEvent.click(screen.getByRole("button", { name: /O\(n\^2\)/ }));
    expect(screen.getByText("Question 1 of 3")).toBeTruthy();

    // ArrowRight advances to Q2; ArrowLeft returns to Q1.
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText("Question 2 of 3")).toBeTruthy();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(screen.getByText("Question 1 of 3")).toBeTruthy();
  });
});
