import { describe, expect, it } from "vitest";
import { EMPTY_CANVAS } from "@/lib/workspace/canvas-state";
import { takeReadyBuilderBoard, type BuilderBoard } from "@/lib/voice/take-ready-builder-board";

const board = (version: number): BuilderBoard => ({ canvas: EMPTY_CANVAS, version });
const versions = (boards: BuilderBoard[]) => boards.map((each) => each.version);

describe("takeReadyBuilderBoard", () => {
  it("shows nothing while an earlier voice change is still held", () => {
    const { ready, waiting } = takeReadyBuilderBoard([board(4)], [3]);
    expect(ready).toBeNull();
    expect(versions(waiting)).toEqual([4]);
  });

  it("shows a board once the voice change before it fires, though a later one is held (Hydrogen p2g starvation)", () => {
    // Voice changes 3 and 5 held, builder boards 4 and 6 waiting; change 3 fires.
    const { ready, waiting } = takeReadyBuilderBoard([board(4), board(6)], [5]);
    expect(ready?.version).toBe(4);
    expect(versions(waiting)).toEqual([6]);
  });

  it("takes the newest board that is free and drops the older ones it replaces", () => {
    const { ready, waiting } = takeReadyBuilderBoard([board(6), board(2), board(4)], [5]);
    expect(ready?.version).toBe(4);
    expect(versions(waiting)).toEqual([6]);
  });

  it("takes the newest board when nothing is held", () => {
    const { ready, waiting } = takeReadyBuilderBoard([board(4), board(6)], []);
    expect(ready?.version).toBe(6);
    expect(waiting).toEqual([]);
  });

  it("has nothing to show when nothing waits", () => {
    expect(takeReadyBuilderBoard([], [3])).toEqual({ ready: null, waiting: [] });
  });
});
