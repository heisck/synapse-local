import { describe, expect, it } from "vitest";
import { DIAGRAM_NODE_WIDTH, DIAGRAM_SPACING, layoutDiagram, pickDiagramLayout } from "@/lib/widgets/layout-diagram";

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

  it("widens the gap between left-to-right layers so the longest edge label fits between the boxes", () => {
    const boxes = nodes("code", "compiler", "machine");
    const plain = layoutDiagram(boxes, [{ from: "code", to: "compiler" }, { from: "compiler", to: "machine" }], "right");
    expect(plain.get("compiler")!.x - plain.get("code")!.x).toBe(DIAGRAM_SPACING.across);
    const labelled = layoutDiagram(boxes, [{ from: "code", to: "compiler", label: "goes into" }, { from: "compiler", to: "machine", label: "translates into" }], "right");
    const gap = labelled.get("compiler")!.x - labelled.get("code")!.x - DIAGRAM_NODE_WIDTH;
    expect(gap).toBeGreaterThanOrEqual("translates into".length * 6.5);
    expect(labelled.get("machine")!.x - labelled.get("compiler")!.x).toBe(labelled.get("compiler")!.x - labelled.get("code")!.x);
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

describe("pickDiagramLayout", () => {
  const chain = Array.from({ length: 7 }, (_, i) => ({ id: `n${i}` }));
  const links = chain.slice(1).map((node, i) => ({ from: `n${i}`, to: node.id, label: "pumped out" }));

  it("wraps a long labelled chain into rows that read like text in a wide box, and stacks it in a tall one", () => {
    // 2026-12-09 round 4: seven heart steps ran down the middle of a wide box, small and cut off.
    const wide = pickDiagramLayout(chain, links, { width: 1170, height: 520 });
    expect(wide.direction).toBe("right");
    expect(wide.rows).toBeGreaterThan(1);
    const placed = layoutDiagram(chain, links, "right", wide.rows);
    expect(placed.get("n1")!.y).toBe(placed.get("n0")!.y);
    expect(placed.get("n1")!.x).toBeGreaterThan(placed.get("n0")!.x);
    expect(placed.get("n6")!.y).toBeGreaterThan(placed.get("n0")!.y);
    expect(pickDiagramLayout(chain, links, { width: 400, height: 900 })).toEqual({ direction: "down", rows: 1 });
  });

  it("keeps a wide, shallow tree top-down in a wide box", () => {
    const tree = [{ id: "root" }, ...Array.from({ length: 6 }, (_, i) => ({ id: `c${i}` }))];
    expect(pickDiagramLayout(tree, tree.slice(1).map((node) => ({ from: "root", to: node.id })), { width: 1300, height: 560 })).toEqual({ direction: "down", rows: 1 });
  });

  it("wraps rows without overlapping boxes, even for a branching graph", () => {
    const graph = [...chain, { id: "side" }];
    const placed = [...layoutDiagram(graph, [...links, { from: "n2", to: "side" }], "right", 3).values()].map((p) => `${p.x},${p.y}`);
    expect(new Set(placed).size).toBe(graph.length);
  });

  it("falls back to top-down before the box is measured or with no nodes", () => {
    expect(pickDiagramLayout(chain, links, { width: 0, height: 0 })).toEqual({ direction: "down", rows: 1 });
    expect(pickDiagramLayout([], [], { width: 900, height: 300 })).toEqual({ direction: "down", rows: 1 });
  });
});
