// @vitest-environment jsdom
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { placeBackdropHeads, PlanTrailBackdrop, trailWavePhase } from "@/components/plan/plan-trail-backdrop";

describe("PlanTrailBackdrop", () => {
  afterEach(cleanup);

  it("draws only outlined mascot heads, with no trees, birds or sky scenery", () => {
    const { container } = render(
      <svg>
        <PlanTrailBackdrop width={1400} height={640} seed="deck-a" />
      </svg>,
    );
    const heads = container.querySelectorAll("[data-backdrop-head]");
    expect(heads.length).toBe(4);
    expect(container.querySelector("mask#synapse-head-outline")).not.toBeNull();
    expect(container.querySelector("symbol#synapse-head-silhouette rect")?.getAttribute("mask")).toBe("url(#synapse-head-outline)");
    // Outline = stroked shape in white minus the filled shape in black.
    const [outer, inner] = container.querySelectorAll("mask#synapse-head-outline > g");
    expect(outer.getAttribute("stroke")).toBe("white");
    expect(inner.getAttribute("fill")).toBe("black");
    expect(container.querySelectorAll("[data-flora], [data-birds], [data-celestial]").length).toBe(0);
  });

  it("scatters the same heads for the same course and keeps every head inside the stage", () => {
    const first = placeBackdropHeads(2400, 640, "fingerprint-1");
    expect(placeBackdropHeads(2400, 640, "fingerprint-1")).toEqual(first);
    expect(placeBackdropHeads(2400, 640, "fingerprint-2")).not.toEqual(first);
    for (const head of first) {
      expect(head.x).toBeGreaterThanOrEqual(0);
      expect(head.x + head.width).toBeLessThanOrEqual(2400);
      expect(head.y).toBeGreaterThanOrEqual(0);
      expect(head.opacity).toBeGreaterThan(0);
      expect(head.opacity).toBeLessThanOrEqual(0.12);
    }
  });

  it("still draws two heads on a narrow stage and a 0 to 3 wave phase for any seed", () => {
    expect(placeBackdropHeads(300, 640, "x")).toHaveLength(2);
    for (const seed of ["", "a", "b".repeat(64)]) {
      const phase = trailWavePhase(seed);
      expect(phase).toBeGreaterThanOrEqual(0);
      expect(phase).toBeLessThanOrEqual(3);
    }
  });
});
