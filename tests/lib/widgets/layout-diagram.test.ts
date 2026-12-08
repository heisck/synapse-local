import { describe, expect, it } from "vitest";
import { DIAGRAM_SPACING, layoutDiagram } from "@/lib/widgets/layout-diagram";

const nodes = (...ids: string[]) => ids.map((id) => ({ id }));
const edge = (from: string, to: string) => ({ from, to });

describe("layoutDiagram", () => {
  it("puts a tree's levels in rows and centres each row", () => {
    const at = layoutDiagram(nodes("A", "B", "C", "D"), [edge("A", "B"), edge("A", "C"), edge("B", "D")]);
    expect(at.get("A")).toEqual({ x: 0, y: 0 });
    expect(at.get("B")).toEqual({ x: -DIAGRAM_SPACING.across / 2, y: DIAGRAM_SPACING.along });
    expect(at.get("C")).toEqual({ x: DIAGRAM_SPACING.across / 2, y: DIAGRAM_SPACING.along });
    expect(at.get("D")).toEqual({ x: 0, y: 2 * DIAGRAM_SPACING.along });
  });

  it("lays out left to right when asked", () => {
    const at = layoutDiagram(nodes("A", "B"), [edge("A", "B")], "right");
    expect(at.get("B")).toEqual({ x: DIAGRAM_SPACING.across, y: 0 });
  });

  it("places every node of a cycle, unreachable parts and lone nodes without overlap", () => {
    const at = layoutDiagram(nodes("X", "Y", "Z", "lone"), [edge("X", "Y"), edge("Y", "Z"), edge("Z", "X")]);
    expect(at.size).toBe(4);
    const spots = [...at.values()].map((p) => `${p.x},${p.y}`);
    expect(new Set(spots).size).toBe(4);
  });

  it("ignores edges to unknown nodes and self-loops", () => {
    const at = layoutDiagram(nodes("A"), [edge("A", "ghost"), edge("A", "A")]);
    expect([...at.keys()]).toEqual(["A"]);
  });

  it("handles 40 nodes in a chain quickly", () => {
    const ids = Array.from({ length: 40 }, (_, i) => `n${i}`);
    const at = layoutDiagram(nodes(...ids), ids.slice(1).map((id, i) => edge(ids[i], id)));
    expect(at.get("n39")?.y).toBe(39 * DIAGRAM_SPACING.along);
  });
});
