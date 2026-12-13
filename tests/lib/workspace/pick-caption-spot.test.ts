import { describe, expect, it } from "vitest";
import { CAPTION_MAX_WIDTH_PX, CAPTION_MIN_WIDTH_PX, CAPTION_ROOM_PX, FOCUS_WEIGHT, captionSizes, captionSpotPosition, describeBoardForCaption, pickCaptionSpot, planCaptionSize } from "@/lib/workspace/pick-caption-spot";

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
    // Every spot hides the full-board drawing; the current one hides a little more, not enough to move for.
    const everywhere = { left: 0, top: 0, width: 1300, height: 700 };
    const small = { left: 400, top: 600, width: 40, height: 40 };
    expect(pickCaptionSpot(board, card, [everywhere, small], "bottom-centre").spot).toBe("bottom-centre");
    expect(pickCaptionSpot(board, card, [everywhere, small]).spot).not.toBe("bottom-centre");
  });

  it("never stays on a spot that hides something when another hides nothing (Astra review, 2026-12-12)", () => {
    const small = { left: 400, top: 600, width: 40, height: 40 };
    expect(pickCaptionSpot(board, card, [small], "bottom-centre").spot).not.toBe("bottom-centre");
  });

  it("covers the document's page rather than the model's drawing when no spot is clear (owner, 2026-12-12)", () => {
    // The owner's screenshot: the widget draws over the top left, the zoomed page fills the bottom half. The top-right
    // card hid less in area (a strip of the widget) than any bottom card (all page), so it sat on the widget.
    const widget = { left: 0, top: 0, width: 1000, height: 340, id: "stages" };
    const page = { left: 0, top: 360, width: 1300, height: 340, id: "slide", page: true };
    expect(pickCaptionSpot(board, card, [widget, page]).spot).toBe("bottom-centre");
    // It also leaves the widget when it already sits there.
    expect(pickCaptionSpot(board, card, [widget, page], "top-right").spot).toBe("bottom-centre");
    // A clear spot still beats the page.
    expect(pickCaptionSpot(board, card, [{ ...page, top: 0, height: 340 }]).spot).toBe("bottom-centre");
    expect(pickCaptionSpot(board, card, [page]).spot.startsWith("top")).toBe(true);
  });

  it("guards the page as the model's drawing while the model points at it", () => {
    const widget = { left: 0, top: 0, width: 1300, height: 340, id: "stages" };
    const taught = { left: 0, top: 360, width: 1300, height: 340, id: "slide", weight: FOCUS_WEIGHT };
    expect(pickCaptionSpot(board, card, [widget, taught]).spot.startsWith("top")).toBe(true);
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

describe("the card's width (owner, 2026-12-12: the card covered the box above a centred slide)", () => {
  // The owner's screen: a box over the full width, the page below it moved right, CAPTION_ROOM_PX free on its left.
  const screen = { width: 1000, height: 790 };
  const ownCard = { width: CAPTION_MAX_WIDTH_PX, height: 160, textHeight: 80 };
  const topBox = { left: 0, top: 0, width: 1000, height: 330 };
  const page = { left: CAPTION_ROOM_PX + 8, top: 350, width: 1000 - CAPTION_ROOM_PX - 16, height: 420 };

  it("tries widths from the widest down to the narrowest, taller as the words re-wrap", () => {
    const sizes = captionSizes(screen, ownCard);
    expect(sizes[0]).toEqual({ width: CAPTION_MAX_WIDTH_PX, height: 160 });
    expect(sizes.at(-1)!.width).toBe(CAPTION_MIN_WIDTH_PX);
    expect(sizes.at(-1)!.height).toBe(Math.ceil(80 + (80 * CAPTION_MAX_WIDTH_PX) / CAPTION_MIN_WIDTH_PX));
    expect(sizes.map((size) => size.width)).toEqual([...sizes.map((size) => size.width)].sort((a, b) => b - a));
  });

  it("narrows into the free corner beside the page instead of covering the box above it", () => {
    const place = pickCaptionSpot(screen, ownCard, [topBox, page], undefined, [], captionSizes(screen, ownCard));
    expect(place.spot).toBe("bottom-left");
    expect(place.width).toBe(CAPTION_MIN_WIDTH_PX);
  });

  it("stays at full width when the full-width card hides nothing", () => {
    const place = pickCaptionSpot(screen, ownCard, [{ left: 0, top: 0, width: 1000, height: 400 }], undefined, [], captionSizes(screen, ownCard));
    expect(place).toEqual({ spot: "bottom-centre", nudge: 0 });
  });

  it("does not narrow to save a sliver: a narrower card must hide clearly less", () => {
    const sliver = { left: 148, top: 625, width: 4, height: 4 };
    const place = pickCaptionSpot(screen, ownCard, [sliver], undefined, [], captionSizes(screen, ownCard));
    expect(place.width).toBeUndefined();
  });

  it("narrows to a clear spot rather than cover a few words at a wider one (browser test, 2026-12-12)", () => {
    // Words 28 px under a 512 px card at the top left; a 464 px card there hides nothing.
    const board = { width: 1060, height: 700 };
    const words = { left: 496, top: 40, width: 204, height: 57 };
    const page = { left: 32, top: 132, width: 996, height: 560 };
    const sizes = [{ width: 512, height: 84 }, { width: 464, height: 96 }];
    const place = pickCaptionSpot(board, { width: 512, height: 84 }, [words, page], "top-left", [], sizes);
    // It centres in the free span left of the words (12..488), not across the board onto them.
    expect(place).toEqual({ spot: "top-left", nudge: 0, width: 464, shift: 6 });
  });

  it("sits clear of every box frame rather than over a box's empty part (p4g, 2026-12-12)", () => {
    // p4g at 1440x900: the slide on the left, a tall widget on the right drawn only in its top half, the mascot bottom
    // left. Bottom-centre hid nothing but crossed the widget's frame while the space under the slide was empty.
    const board = { width: 1420, height: 880 };
    const ownCard = { width: CAPTION_MAX_WIDTH_PX, height: 150, textHeight: 90 };
    const slideFrame = { left: 20, top: 10, width: 954, height: 545, frame: true };
    const pageDrawn = { left: 28, top: 18, width: 938, height: 529, page: true };
    const widgetFrame = { left: 986, top: 10, width: 410, height: 848, frame: true };
    const widgetDrawn = { left: 1000, top: 60, width: 380, height: 340 };
    const mascot = { left: 0, top: 800, width: 70, height: 70 };
    const place = pickCaptionSpot(board, ownCard, [pageDrawn, widgetDrawn, slideFrame, widgetFrame], "bottom-centre", [mascot], captionSizes(board, ownCard));
    const size = captionSizes(board, ownCard).find((each) => each.width === (place.width ?? CAPTION_MAX_WIDTH_PX))!;
    const at = captionSpotPosition(place.spot, board, size);
    const rect = { ...at, top: at.top + (place.spot.startsWith("bottom") ? -place.nudge : place.nudge), ...size };
    expect(rect.left + rect.width).toBeLessThanOrEqual(widgetFrame.left);
    expect(rect.top).toBeGreaterThanOrEqual(slideFrame.top + slideFrame.height);
  });

  it("still prefers a box's empty part to covering the page or the model's drawing", () => {
    const board = { width: 1000, height: 600 };
    const frame = { left: 0, top: 0, width: 1000, height: 600, frame: true };
    const drawnTop = { left: 0, top: 0, width: 1000, height: 300 };
    expect(pickCaptionSpot(board, card, [drawnTop, frame]).spot).toBe("bottom-centre");
  });

  it("leaves out sizes taller than the card may grow", () => {
    const short = { width: 1000, height: 300 };
    const sizes = captionSizes(short, { width: CAPTION_MAX_WIDTH_PX, height: 120, textHeight: 100 });
    expect(sizes.every((size, index) => index === 0 || size.height <= 300 * 0.45)).toBe(true);
    expect(sizes.length).toBeLessThan(captionSizes(screen, ownCard).length);
  });
});

describe("a card that does not hop (owner's screencast, 2026-12-12: the transcript box kept moving while words came)", () => {
  // The owner's "Cash account" board: one widget fills the board; it draws a title, two headings and a line at the bottom.
  const board = { width: 1400, height: 860 };
  const frame = { left: 10, top: 10, width: 1380, height: 840, frame: true };
  const title = { left: 520, top: 100, width: 360, height: 50 };
  const headings = { left: 330, top: 160, width: 740, height: 50 };
  const line = { left: 450, top: 780, width: 500, height: 30 };
  const drawn = [title, headings, line, frame];

  it("plans every caption at three lines, so a short one and a long one get the same place", () => {
    const short = planCaptionSize({ width: CAPTION_MAX_WIDTH_PX, height: 70 }, 28, 28);
    const long = planCaptionSize({ width: CAPTION_MAX_WIDTH_PX, height: 126 }, 84, 28);
    expect(short).toEqual(long);
    const first = pickCaptionSpot(board, short, drawn, undefined, [], captionSizes(board, short));
    expect(pickCaptionSpot(board, long, drawn, first.spot, [], captionSizes(board, long))).toEqual(first);
    // A card already taller than three lines (the learner's long words) is placed at its own height.
    expect(planCaptionSize({ width: 600, height: 200 }, 160, 20)).toEqual({ width: 600, height: 200, textHeight: 160 });
    // No line height read (a test DOM): the card's own size.
    expect(planCaptionSize({ width: 600, height: 70 }, 28, Number.NaN)).toEqual({ width: 600, height: 70, textHeight: 28 });
  });

  it("stays at full width over a box's empty part instead of narrowing to cover less of it", () => {
    const sized = { width: CAPTION_MAX_WIDTH_PX, height: 110, textHeight: 84 };
    expect(pickCaptionSpot(board, sized, [frame], undefined, [], captionSizes(board, sized))).toEqual({ spot: "bottom-centre", nudge: 0 });
  });

  it("holds its spot while only its words change, even when another spot is now clearer", () => {
    const card = { width: 600, height: 120 };
    const lowFrame = { left: 300, top: 500, width: 800, height: 360, frame: true };
    expect(pickCaptionSpot(board, card, [lowFrame], "bottom-centre").spot).not.toBe("bottom-centre");
    expect(pickCaptionSpot(board, card, [lowFrame], "bottom-centre", [], [card], true).spot).toBe("bottom-centre");
  });

  it("still moves a held card whose words grew over the model's drawing", () => {
    const card = { width: 600, height: 200 };
    const low = { left: 300, top: 690, width: 800, height: 40 };
    expect(pickCaptionSpot(board, card, [low], "bottom-centre", [], [card], true).spot).not.toBe("bottom-centre");
  });

  it("describes the board the same until a box or the mascot moves", () => {
    const mascot = { left: 0, top: 790, width: 60, height: 60 };
    const key = describeBoardForCaption(board, drawn, [mascot]);
    expect(describeBoardForCaption(board, drawn.map((rect) => ({ ...rect })), [mascot])).toBe(key);
    expect(describeBoardForCaption(board, [{ ...title, top: 120 }, headings, line, frame], [mascot])).not.toBe(key);
    expect(describeBoardForCaption(board, drawn, [{ ...mascot, left: 1340 }])).not.toBe(key);
  });
});
