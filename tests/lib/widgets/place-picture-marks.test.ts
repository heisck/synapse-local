import { describe, expect, it } from "vitest";
import { drawnPictureRect, placePictureMarks } from "@/lib/widgets/place-picture-marks";

describe("drawnPictureRect", () => {
  it("letterboxes a wide picture in a tall frame under contain", () => {
    expect(drawnPictureRect({ width: 400, height: 400 }, { width: 800, height: 400 }, "contain")).toEqual({ left: 0, top: 100, width: 400, height: 200 });
  });

  it("crops a wide picture to fill a square frame under cover", () => {
    expect(drawnPictureRect({ width: 400, height: 400 }, { width: 800, height: 400 }, "cover")).toEqual({ left: -200, top: 0, width: 800, height: 400 });
  });

  it("is null while either size is unknown, as for an SVG with no size of its own", () => {
    expect(drawnPictureRect({ width: 400, height: 300 }, { width: 0, height: 0 }, "contain")).toBeNull();
    expect(drawnPictureRect({ width: 0, height: 300 }, { width: 10, height: 10 }, "contain")).toBeNull();
  });
});

describe("placePictureMarks", () => {
  const marks = [{ x: 0, y: 0, label: "top left" }, { x: 50, y: 50, label: "middle" }, { x: 100, y: 100, label: "bottom right" }];

  it("puts marks on the drawn picture, not on its letterbox bars", () => {
    const placed = placePictureMarks(marks, { width: 400, height: 400 }, { width: 800, height: 400 }, "contain");
    expect(placed.map(({ left, top }) => [left, top])).toEqual([[0, 100], [200, 200], [400, 300]]);
  });

  it("drops marks cropped off by cover but keeps the numbers of the rest", () => {
    const placed = placePictureMarks(marks, { width: 400, height: 400 }, { width: 800, height: 400 }, "cover");
    expect(placed.map((mark) => mark.index)).toEqual([1]);
    expect(placed[0]).toMatchObject({ left: 200, top: 200, label: "middle" });
  });

  it("falls back to the whole frame when the picture's size is unknown", () => {
    const placed = placePictureMarks([{ x: 25, y: 75, label: "a" }], { width: 400, height: 200 }, { width: 0, height: 0 }, "contain");
    expect(placed[0]).toMatchObject({ left: 100, top: 150 });
  });

  it("returns nothing for no marks", () => {
    expect(placePictureMarks([], { width: 400, height: 200 }, { width: 10, height: 10 }, "contain")).toEqual([]);
  });
});
