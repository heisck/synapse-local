import { describe, expect, it } from "vitest";
import { FOCUS_WEIGHT, captionSpotPosition, pickCaptionSpot } from "@/lib/workspace/pick-caption-spot";

const board = { width: 1300, height: 700 };
const card = { width: 600, height: 120 };

describe("pickCaptionSpot", () => {
  it("sits at the bottom middle of an empty board", () => {
    expect(pickCaptionSpot(board, card, []).spot).toBe("bottom-centre");
    expect(captionSpotPosition("bottom-centre", board, card)).toEqual({ left: 350, top: 568 });
  });

  it("moves to a bottom corner when the bottom middle covers a box's drawing", () => {
    const diagram = { left: 300, top: 400, width: 700, height: 300 };
    expect(pickCaptionSpot(board, card, [diagram]).spot).not.toBe("bottom-centre");
  });

  it("would rather cover a bigger old box than a smaller box being taught (eval p5l)", () => {
    const oldBottom = { left: 0, top: 450, width: 1300, height: 250 };
    const taughtTop = { left: 0, top: 0, width: 1300, height: 100 };
    expect(pickCaptionSpot(board, card, [oldBottom, taughtTop]).spot).toMatch(/^top/);
    expect(pickCaptionSpot(board, card, [oldBottom, { ...taughtTop, weight: FOCUS_WEIGHT }]).spot).toMatch(/^bottom/);
  });

  it("goes to the top when the whole bottom is drawn on", () => {
    const table = { left: 0, top: 450, width: 1300, height: 250 };
    expect(pickCaptionSpot(board, card, [table]).spot).toBe("top-centre");
  });

  it("stays put unless another spot is clearly better, so it does not hop as boxes change", () => {
    const small = { left: 400, top: 600, width: 40, height: 40 };
    expect(pickCaptionSpot(board, card, [small], "bottom-centre").spot).toBe("bottom-centre");
    expect(pickCaptionSpot(board, card, [small]).spot).not.toBe("bottom-centre");
  });

  it("uses only middle spots when the card is as wide as the board", () => {
    const narrow = { width: 600, height: 700 };
    const drawnLow = { left: 0, top: 500, width: 600, height: 200 };
    expect(pickCaptionSpot(narrow, { width: 576, height: 120 }, [drawnLow]).spot).toBe("top-centre");
  });

  it("never places the card off a board smaller than itself", () => {
    expect(captionSpotPosition("bottom-right", { width: 300, height: 80 }, card)).toEqual({ left: 0, top: 0 });
  });
  it("steps up just clear of the floating mascot rather than leaving the bottom (owner, 2026-12-11)", () => {
    const board = { width: 1200, height: 700 };
    const card = { width: 700, height: 110 };
    // Card bottom at 688, mascot top at 620: lift by 68 plus an 8 px gap.
    const mascot = { left: 560, top: 620, width: 64, height: 64 };
    expect(pickCaptionSpot(board, card, [], undefined, [mascot])).toEqual({ spot: "bottom-centre", nudge: 76 });
    const cornerMascot = { left: 12, top: 620, width: 64, height: 64 };
    expect(pickCaptionSpot(board, { width: 400, height: 110 }, [], undefined, [cornerMascot])).toEqual({ spot: "bottom-centre", nudge: 0 });
  });

  it("goes to the top when stepping up over the mascot would hide drawing the top leaves bare", () => {
    const board = { width: 1200, height: 700 };
    const card = { width: 700, height: 110 };
    const mascot = { left: 560, top: 620, width: 64, height: 64 };
    const middleText = { left: 0, top: 480, width: 1200, height: 130 };
    expect(pickCaptionSpot(board, card, [middleText], undefined, [mascot])).toEqual({ spot: "top-centre", nudge: 0 });
  });

  it("steps down from the top when the mascot sits in a top corner", () => {
    const board = { width: 390, height: 700 };
    const card = { width: 366, height: 110 };
    const mascot = { left: 12, top: 12, width: 64, height: 64 };
    const lowText = { left: 0, top: 400, width: 390, height: 300 };
    expect(pickCaptionSpot(board, card, [lowText], undefined, [mascot])).toEqual({ spot: "top-centre", nudge: 72 });
  });

  it("drops a spot that would leave the board, and sits bottom middle when none is left", () => {
    const board = { width: 400, height: 200 };
    const card = { width: 376, height: 150 };
    const mascot = { left: 0, top: 0, width: 400, height: 200 };
    expect(pickCaptionSpot(board, card, [], undefined, [mascot])).toEqual({ spot: "bottom-centre", nudge: 0 });
  });
});
