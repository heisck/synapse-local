import { describe, expect, it } from "vitest";
import {
  detectWidgetSceneCounts,
  detectWidgetSceneNotes,
  PlanScreenCapturer,
  resolveScreenWidgetScenes,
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

it("merges multi-box screen assembly before any explanation text instead of creating repeated empty screens", () => {
  const cap = new PlanScreenCapturer();
  const story = {
    id: "hci_story",
    kind: "widget" as const,
    title: "From Code to Human Experience",
    content: `<div data-scene="1" data-scene-note="Scene 1">A</div><div data-scene="2" data-scene-note="Scene 2">B</div>`,
    cell: { column: 1, row: 1, columnSpan: 2, rowSpan: 12 },
  };
  const lab = {
    id: "hci_lab",
    kind: "text" as const,
    title: "Compare Both Lenses",
    content: "Compare",
    cell: { column: 3, row: 1, columnSpan: 2, rowSpan: 6 },
  };
  const takeaways = {
    id: "takeaways",
    kind: "text" as const,
    title: "Key Takeaways",
    content: "Summary",
    cell: { column: 3, row: 7, columnSpan: 2, rowSpan: 6 },
  };

  cap.noteCanvas(makeCanvas([story]));
  cap.noteCanvas(makeCanvas([story, lab]));
  cap.noteCanvas(makeCanvas([story, lab, takeaways]));
  cap.noteText("One complete explanation for the assembled board.");

  const screens = cap.finalize("What Is HCI");
  expect(screens).toHaveLength(1);
  expect(screens[0].canvas.elements.map((e) => e.id)).toEqual(["hci_story", "hci_lab", "takeaways"]);
  expect(screens[0].widgetScenes).toEqual({ hci_story: 2 });
  expect(screens[0].explanation).toBe("One complete explanation for the assembled board.");
});

it("does not replay unchanged carried-over multi-scene widgets on later screens, but plays updated ones", () => {
  const cap = new PlanScreenCapturer();
  const v1 = `<div data-scene="1" data-scene-note="First">1</div><div data-scene="2" data-scene-note="Second">2</div>`;
  const v2 = `<div data-scene="1" data-scene-note="Updated 1">1b</div><div data-scene="2" data-scene-note="Updated 2">2b</div>`;
  const story1 = { id: "story", kind: "widget" as const, title: "Story", content: v1, cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 } };
  const side = { id: "side", kind: "text" as const, title: "Side", content: "Extra", cell: { column: 2, row: 1, columnSpan: 1, rowSpan: 1 } };

  cap.noteCanvas(makeCanvas([story1]));
  cap.noteText("Step 1 explanation.");
  cap.noteCanvas(makeCanvas([story1, side]));
  cap.noteText("Step 2 explanation.");
  cap.noteCanvas(makeCanvas([{ ...story1, content: v2 }, side]));
  cap.noteText("Step 3 explanation.");

  const screens = cap.finalize("Story");
  expect(screens).toHaveLength(3);
  expect(screens[0].widgetScenes).toEqual({ story: 2 });
  expect(screens[1].widgetScenes).toEqual({});
  expect(screens[2].widgetScenes).toEqual({ story: 2 });

  const resolved = resolveScreenWidgetScenes(screens);
  expect(resolved[0]).toEqual({ active: { story: 2 }, settled: {} });
  expect(resolved[1]).toEqual({ active: {}, settled: { story: 2 } });
  expect(resolved[2]).toEqual({ active: { story: 2 }, settled: {} });
});
