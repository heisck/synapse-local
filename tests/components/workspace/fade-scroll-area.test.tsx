// @vitest-environment jsdom
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { FadeScrollArea, scrollFadeFor } from "@/components/workspace/fade-scroll-area";

describe("scrollFadeFor", () => {
  it("fades no edge when everything fits", () => {
    expect(scrollFadeFor(0, 300, 300)).toBe("none");
    expect(scrollFadeFor(0, 300, 0)).toBe("none");
  });
  it("fades the bottom at the top of a long list, both edges in the middle, and the top at the end", () => {
    expect(scrollFadeFor(0, 300, 900)).toBe("bottom");
    expect(scrollFadeFor(200, 300, 900)).toBe("both");
    expect(scrollFadeFor(600, 300, 900)).toBe("top");
  });
  it("allows a pixel of rounding at either end", () => {
    expect(scrollFadeFor(0.5, 300, 900)).toBe("bottom");
    expect(scrollFadeFor(599.5, 300, 900)).toBe("top");
  });
});

describe("FadeScrollArea", () => {
  it("marks the hidden edge as the list scrolls, and hides the scrollbar", () => {
    render(<FadeScrollArea data-testid="area"><p>rows</p></FadeScrollArea>);
    const area = screen.getByTestId("area");
    expect(area.className).toContain("scrollbar-hidden");
    expect(area.getAttribute("data-scroll-fade")).toBeNull();
    Object.defineProperty(area, "clientHeight", { configurable: true, value: 300 });
    Object.defineProperty(area, "scrollHeight", { configurable: true, value: 900 });
    area.scrollTop = 300;
    fireEvent.scroll(area);
    expect(area.getAttribute("data-scroll-fade")).toBe("both");
    area.scrollTop = 600;
    fireEvent.scroll(area);
    expect(area.getAttribute("data-scroll-fade")).toBe("top");
  });
});
