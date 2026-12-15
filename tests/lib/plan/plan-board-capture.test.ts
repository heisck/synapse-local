import { describe, expect, it } from "vitest";
import {
  detectWidgetSceneCounts,
  detectWidgetSceneNotes,
  PlanScreenCapturer,
} from "@/lib/plan/plan-board-capture";
import type { CanvasState } from "@/lib/workspace/canvas-state";

function makeCanvas(elements: CanvasState["elements"]): CanvasState {
  return { grid: { columns: 2, rows: 1 }, elements };
}

describe("PlanScreenCapturer & scene detection", () => {
  it("replaces a broken draft in place during repair, then appends new steps on progressive reveals", () => {
    const cap = new PlanScreenCapturer();

    // Draft 1: model puts box "ledger" (say it fails measurement verdict: "fix").
    cap.noteCanvas(
      makeCanvas([
        { id: "ledger", kind: "text", title: "Double Entry", content: "Broken draft", cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 } },
      ]),
    );
    // Repair call immediately updates "ledger" with NO new explanation text between them -> replaces Step 1 in place!
    cap.noteCanvas(
      makeCanvas([
        { id: "ledger", kind: "text", title: "Double Entry", content: "Clean fitted box", cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 } },
      ]),
    );
    cap.noteText("Every business event touches two sides of the balance sheet.");

    // Progressive reveal: model adds box "example" beside "ledger" after explaining Step 1 -> creates Step 2!
    cap.noteCanvas(
      makeCanvas([
        { id: "ledger", kind: "text", title: "Double Entry", content: "Clean fitted box", cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 } },
        { id: "example", kind: "text", title: "Worked Example", content: "Cash +$500, Capital +$500", cell: { column: 2, row: 1, columnSpan: 1, rowSpan: 1 } },
      ]),
    );
    cap.noteText("Here cash rises on the left while owner capital rises on the right.");

    const screens = cap.finalize("Double Entry");
    expect(screens).toHaveLength(2);
    expect(screens[0].canvas.elements[0].content).toBe("Clean fitted box");
    expect(screens[0].explanation).toContain("two sides");
    expect(screens[1].canvas.elements).toHaveLength(2);
    expect(screens[1].explanation).toContain("owner capital");
  });

  it("strips slide boxes and detects multi-scene widgets and scene notes", () => {
    const canvas = makeCanvas([
      { id: "slide", kind: "slide", title: "Slide", content: "", cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 } },
      {
        id: "anim",
        kind: "widget",
        title: "Ledger Balance",
        content: `<div data-scene="1" data-scene-note="Start with $0">0</div><div data-scene="2" data-scene-note="Cash increases by $500">500</div><div data-scene="3">Done</div>`,
        cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 },
      },
    ]);

    expect(detectWidgetSceneCounts(canvas)).toEqual({ anim: 3 });
    expect(detectWidgetSceneNotes(canvas)).toEqual({
      1: "Start with $0",
      2: "Cash increases by $500",
    });

    const cap = new PlanScreenCapturer();
    cap.noteCanvas(canvas);
    const screens = cap.finalize("Ledger");
    expect(screens[0].canvas.elements.some((el) => el.kind === "slide")).toBe(false);
    expect(screens[0].widgetScenes).toEqual({ anim: 3 });
  });
});

it("keeps short explained steps and reads math and apostrophes in scene notes", () => {
  const cap = new PlanScreenCapturer();
  const board = makeCanvas([{
    id: "work", kind: "widget", title: "Working", cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 },
    content: `<div data-scene="1+" data-scene-note="Leo's share is &lt; 5">L</div>
      <div data-scene-note="M > L" data-scene=2+>M</div>`,
  }]);
  expect(detectWidgetSceneCounts(board)).toEqual({ work: 2 });
  expect(detectWidgetSceneNotes(board)).toEqual({ 1: "Leo's share is < 5", 2: "M > L" });
  cap.noteCanvas(board);
  cap.noteText("Halve it.");
  cap.noteCanvas({ ...board, elements: [{ ...board.elements[0], content: "L = 3" }] });
  expect(cap.finalize("Work").map(s => s.explanation)).toEqual(["Halve it.", ""]);
});
