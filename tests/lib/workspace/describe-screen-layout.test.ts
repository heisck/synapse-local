import { describe, expect, it } from "vitest";
import { describeScreenLayout } from "@/lib/workspace/describe-screen-layout";

const box = (id: string, width: number, height: number, extra: Record<string, unknown> = {}) =>
  ({ id, kind: "ui", bounds: { x: 0, y: 0, width, height }, coverage: 1, overflowing: false, ...extra });

describe("describeScreenLayout", () => {
  it("says a clean screen is fine, with the board's size and shape and each box in pixels", () => {
    const layout = describeScreenLayout({ board: { width: 1180, height: 620 }, overlaps: [], elements: [box("demo", 1180, 620, { fitScale: 1.4 })] });
    expect(layout).toEqual({
      verdict: "fine",
      board: "1180×620 px (wide, 1.9:1)",
      boxes: ["demo (ui): 1180×620 px, drawn at 1.4×"],
      problems: [],
      advice: ["Every box fits on the screen and is readable."],
    });
  });

  it("lists the commands a widget registered, so the model drives it with a real one", () => {
    const layout = describeScreenLayout({ elements: [box("stack_demo", 600, 400, { kind: "widget", widget: { commands: ["scene", "push"] } }), box("note", 600, 200)], overlaps: [] });
    expect(layout.boxes).toEqual(["stack_demo (widget): 600×400 px, commands: scene, push", "note (ui): 600×200 px"]);
  });

  it("names a cut-off box and says how to give it room", () => {
    const layout = describeScreenLayout({ elements: [box("quiz", 400, 300, { overflowing: true })], overlaps: [] });
    expect(layout.verdict).toBe("fix");
    expect(layout.problems[0]).toMatch(/^quiz is cut off: its content does not fit 400×300 px.*more columns or rows/);
  });

  it("flags a box too small to read, a box partly off screen, overlaps and widget errors", () => {
    const layout = describeScreenLayout({
      elements: [box("tiny", 200, 90), box("low", 600, 300, { coverage: 0.6 }), box("w", 600, 300, { widget: { errors: ["x is not defined"] } })],
      overlaps: [["low", "w"]],
    });
    expect(layout.problems).toEqual([
      "tiny is only 200×90 px, too small to read: hide older boxes or give it more space.",
      "low is partly off the screen (60% shows): hide older boxes or use fewer rows.",
      "w is broken: x is not defined. Fix it now.",
      "low and w overlap.",
    ]);
  });

  it("asks for a fix when a box shows a broken value", () => {
    const layout = describeScreenLayout({ elements: [box("sum", 600, 300, { widget: { brokenValues: ['NaN in "Total: NaN"', 5] } })] });
    expect(layout.verdict).toBe("fix");
    expect(layout.problems).toEqual(['sum shows NaN in "Total: NaN". Unless that is meant, a value is missing or wrong: compute what is shown from the state and fix it.']);
  });

  it("advises on a box that looks empty even at the largest size, but not on one still growing", () => {
    const empty = describeScreenLayout({ elements: [box("intro", 1000, 600, { fitScale: 2, contentFill: 0.3 })] });
    expect(empty.verdict).toBe("fine");
    expect(empty.advice[0]).toMatch(/^intro looks mostly empty: its content fills 30% of its height even drawn at 2×/);
    expect(describeScreenLayout({ elements: [box("intro", 1000, 600, { fitScale: 1.2, contentFill: 0.3 })] }).advice).toEqual(["Every box fits on the screen and is readable."]);
  });

  it("advises hiding finished boxes when more than four share the screen", () => {
    const layout = describeScreenLayout({ elements: ["a", "b", "c", "d", "e"].map((id) => box(id, 400, 300)) });
    expect(layout.advice).toEqual(["5 boxes share the screen: hide the ones the learner is done with so the current idea gets the space."]);
  });

  it("reads malformed or missing measurements without throwing", () => {
    for (const input of [undefined, null, "x", 3, {}, { elements: "no" }, { elements: [null, { id: 4 }, { id: "a", bounds: "?" }], overlaps: [3] }]) {
      const layout = describeScreenLayout(input);
      expect(layout.verdict).toBe("fine");
      expect(layout).not.toHaveProperty("board");
    }
  });

  it("says where the card with the spoken words sits, and says what frees room when it hides a box (owner, 2026-12-12)", () => {
    const board = { width: 1000, height: 790 };
    const clear = describeScreenLayout({ board, elements: [box("flow", 1000, 330)], caption: { spot: "bottom-left", width: 280, height: 210 } });
    expect(clear.caption).toBe("bottom left, 280×210 px");
    expect(clear.verdict).toBe("fine");

    const covering = describeScreenLayout({ board, elements: [box("flow", 1000, 330)], caption: { spot: "top-centre", width: 704, height: 160, hides: [{ id: "flow", share: 0.3 }] } });
    expect(covering.verdict).toBe("fix");
    expect(covering.problems.join(" ")).toMatch(/top middle, 704×160 px\) hides 30% of what flow draws: no clear spot/);
    // Boxes grow into empty cells, so the advice names things the model can do, never "leave a corner".
    expect(covering.problems.join(" ")).not.toMatch(/leave/i);

    const little = describeScreenLayout({ board, elements: [box("flow", 1000, 330)], caption: { spot: "bottom-centre", width: 704, height: 160, hides: [{ id: "flow", share: 0.12 }] } });
    expect(little.verdict).toBe("fine");
    expect(little.advice.join(" ")).toMatch(/hides 12% of what flow draws/);

    const tiny = describeScreenLayout({ board, elements: [box("flow", 1000, 330)], caption: { spot: "bottom-centre", width: 704, height: 160, hides: [{ id: "flow", share: 0.06 }] } });
    expect(tiny.advice).toEqual(["Every box fits on the screen and is readable."]);
  });

  it("names a control the card covers even when it is a tiny share of its box (Astra review, 2026-12-12)", () => {
    const layout = describeScreenLayout({
      board: { width: 1000, height: 790 },
      elements: [box("quiz", 1000, 600)],
      caption: { spot: "bottom-right", width: 280, height: 160, hides: [{ id: "quiz", share: 0.02 }], covers: [{ id: "quiz", control: "Check answer" }, { id: 4, control: "bad" }] },
    });
    expect(layout.verdict).toBe("fix");
    expect(layout.problems).toEqual([expect.stringMatching(/covers "Check answer" in quiz, so the learner cannot press it/)]);
  });

  it("says a part waiting for the voice is not shown yet", () => {
    const layout = describeScreenLayout({ board: { width: 1000, height: 790 }, elements: [{ ...box("step2", 1000, 330), waiting: true }, box("step1", 1000, 330)] });
    expect(layout.boxes[0]).toMatch(/^step2 \(ui\), not shown yet: it draws in when your voice reaches it: 1000×330 px/);
    expect(layout.boxes[1]).not.toMatch(/not shown yet/);
  });

  it("ignores a malformed card measurement", () => {
    for (const caption of [null, "bottom", { spot: 3, width: 10, height: 10 }, { spot: "bottom-left", width: 0, height: 10 }]) {
      const layout = describeScreenLayout({ elements: [box("flow", 1000, 330)], caption });
      expect(layout).not.toHaveProperty("caption");
      expect(layout.verdict).toBe("fine");
    }
  });
});

