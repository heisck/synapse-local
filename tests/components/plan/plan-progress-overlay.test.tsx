// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PlanProgressOverlay } from "@/components/plan/plan-progress-overlay";
import type { TrailProgress } from "@/lib/plan/describe-trail-progress";
import type { PlanTrailNode } from "@/lib/plan/plan-types";

vi.mock("@/lib/plan/plan-sounds", () => ({ playCompletionChime: vi.fn() }));

afterEach(cleanup);

const NEXT: PlanTrailNode = {
  id: "c",
  index: 3,
  sectionId: "s2",
  kind: "activity",
  title: "Practice: slopes",
  goal: "",
  pages: [2],
  concepts: [],
  hasDiagram: false,
  estimatedMinutes: 5,
};

const MIDWAY: TrailProgress = {
  levelsDone: 2,
  levelsTotal: 5,
  sections: [
    { id: "s1", title: "Basics", done: 2, total: 2 },
    { id: "s2", title: "Methods", done: 0, total: 3 },
  ],
  section: { id: "s1", title: "Basics", done: 2, total: 2, position: 1 },
  courseFinished: false,
  next: NEXT,
};

function renderOverlay(trail: TrailProgress, extra: { onNext?: () => void; onBackToTrail?: () => void; missed?: string[] } = {}) {
  const onBackToTrail = extra.onBackToTrail ?? vi.fn();
  render(
    <PlanProgressOverlay
      nodeIndex={2}
      nodeTitle="Graphing lines"
      tier="lesson"
      stars={2}
      scorePercent={80}
      missedConcepts={extra.missed ?? []}
      trail={trail}
      onNext={extra.onNext}
      onBackToTrail={onBackToTrail}
    />,
  );
  return { onBackToTrail };
}

describe("PlanProgressOverlay", () => {
  it("shows the score, the course share by section, and the next level by name", () => {
    renderOverlay(MIDWAY, { onNext: vi.fn() });

    const dialog = screen.getByRole("dialog", { name: "Section complete" });
    expect(dialog.textContent).toContain("Graphing lines");
    expect(dialog.textContent).toContain("80% correct");
    expect(screen.getByLabelText("2 of 3 stars")).toBeTruthy();
    expect(dialog.textContent).toContain("2 of 5 levels");
    expect(dialog.textContent).toContain("Section 1 of 2: Basics, 2 of 2 levels");
    const segments = screen.getByTestId("plan-progress-sections").children;
    expect(segments).toHaveLength(2);
    expect((segments[0].firstElementChild as HTMLElement).style.width).toBe("100%");
    expect((segments[1].firstElementChild as HTMLElement).style.width).toBe("0%");
    expect(screen.getByRole("button", { name: "Next: Practice: slopes" })).toBeTruthy();
  });

  it("names a single section without repeating the course total", () => {
    const section = { id: "s", title: "Queues", done: 1, total: 7, position: 1 };
    renderOverlay({ ...MIDWAY, levelsDone: 1, levelsTotal: 7, sections: [section], section });
    const progress = screen.getByLabelText("Course progress");
    expect(progress.textContent).toContain("Queues");
    expect(progress.textContent?.match(/1 of 7 levels/g)).toHaveLength(1);
    expect(progress.textContent).not.toContain("Section 1 of 1");
  });

  it("names the level as done while its section still has levels left", () => {
    renderOverlay({ ...MIDWAY, section: { id: "s2", title: "Methods", done: 1, total: 3, position: 2 } });
    expect(screen.getByRole("dialog", { name: "Level 2 done" })).toBeTruthy();
  });

  it("lists the missed concepts as worth another look, at most four", () => {
    renderOverlay(MIDWAY, { missed: ["slope", "intercept", "rise", "run", "origin"] });
    expect(screen.getByText(/Worth another look/).parentElement?.textContent).toBe("Worth another look: slope, intercept, rise, run");
  });

  it("opens the next level on Enter and returns to the trail on Escape", () => {
    const onNext = vi.fn();
    const { onBackToTrail } = renderOverlay(MIDWAY, { onNext });

    fireEvent.keyDown(window, { key: "Enter" });
    expect(onNext).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onBackToTrail).toHaveBeenCalledTimes(1);
  });

  it("leaves Enter to a focused button, so Back to trail then Enter does not open the next level", () => {
    const onNext = vi.fn();
    renderOverlay(MIDWAY, { onNext });
    const back = screen.getByRole("button", { name: "Back to trail" });

    const notPrevented = fireEvent.keyDown(back, { key: "Enter" });
    expect(notPrevented).toBe(true);
    expect(onNext).not.toHaveBeenCalled();
  });

  it("ignores a held Enter so a key kept down from the last answer cannot skip the screen", () => {
    const onNext = vi.fn();
    renderOverlay(MIDWAY, { onNext });

    const notPrevented = fireEvent.keyDown(window, { key: "Enter", repeat: true });
    expect(notPrevented).toBe(false);
    expect(onNext).not.toHaveBeenCalled();
  });

  it("keeps Tab on its own buttons, so the level behind it cannot take focus", () => {
    render(<button type="button">Complete level</button>);
    renderOverlay(MIDWAY, { onNext: vi.fn() });
    const next = screen.getByRole("button", { name: "Next: Practice: slopes" });
    const back = screen.getByRole("button", { name: "Back to trail" });

    back.focus();
    fireEvent.keyDown(back, { key: "Tab" });
    expect(document.activeElement).toBe(next);
    fireEvent.keyDown(next, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(back);
    const behind = screen.getByRole("button", { name: "Complete level" });
    behind.focus();
    fireEvent.keyDown(behind, { key: "Tab" });
    expect(document.activeElement).toBe(next);
  });

  it("says the course is complete and offers only the trail when nothing is left", () => {
    const { onBackToTrail } = renderOverlay({
      ...MIDWAY,
      levelsDone: 5,
      sections: [
        { id: "s1", title: "Basics", done: 2, total: 2 },
        { id: "s2", title: "Methods", done: 3, total: 3 },
      ],
      courseFinished: true,
      next: null,
    });

    expect(screen.getByRole("dialog", { name: "Course complete" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Next:/ })).toBeNull();
    fireEvent.keyDown(window, { key: "Enter" });
    expect(onBackToTrail).toHaveBeenCalledTimes(1);
  });

  it("writes no dashes in its copy", () => {
    renderOverlay(MIDWAY, { onNext: vi.fn(), missed: ["slope"] });
    const text = screen.getByRole("dialog").textContent ?? "";
    expect(text).not.toMatch(/[—–]/);
  });
});
