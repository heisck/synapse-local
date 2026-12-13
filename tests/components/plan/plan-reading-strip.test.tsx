// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { PlanReadingStrip } from "@/components/plan/plan-reading-strip";

describe("PlanReadingStrip", () => {
  afterEach(() => {
    cleanup();
  });

  it("shows the bottom scroll blur only when content overflows below and hides it once scrolled to the bottom", async () => {
    const { container } = render(
      <PlanReadingStrip text="1. First line\n2. Second line\n3. Third line\n4. Fourth line\n5. Fifth line" />,
    );

    const scrollBox = container.querySelector(".overflow-y-auto") as HTMLDivElement;
    expect(scrollBox).toBeTruthy();

    // No overflow initially (jsdom defaults heights to 0) -> no bottom blur.
    expect(screen.queryByTestId("plan-reading-bottom-blur")).toBeNull();

    // Simulate overflowing content below the fold.
    Object.defineProperty(scrollBox, "clientHeight", { configurable: true, value: 120 });
    Object.defineProperty(scrollBox, "scrollHeight", { configurable: true, value: 260 });
    Object.defineProperty(scrollBox, "scrollTop", { configurable: true, writable: true, value: 0 });

    act(() => {
      fireEvent.scroll(scrollBox);
    });
    expect(screen.getByTestId("plan-reading-bottom-blur")).toBeTruthy();

    // Scroll all the way to the bottom -> bottom blur clears cleanly.
    scrollBox.scrollTop = 140;
    act(() => {
      fireEvent.scroll(scrollBox);
    });
    expect(screen.queryByTestId("plan-reading-bottom-blur")).toBeNull();
  });
});
