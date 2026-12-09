// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";

type FlowProps = { nodes: { id: string; position: { x: number; y: number } }[]; edges: { id: string; type?: string }[]; onInit?: (instance: unknown) => void };
const seen: { props?: FlowProps } = {};
const fitView = vi.fn(async () => true);
vi.mock("@xyflow/react", () => ({
  MarkerType: { ArrowClosed: "arrowclosed" },
  ReactFlow: (props: FlowProps) => {
    seen.props = props;
    props.onInit?.({ fitView });
    return null;
  },
}));

const { DiagramWidget } = await import("@/components/widgets/media-and-data-widgets");

const chain = Array.from({ length: 7 }, (_, i) => ({ id: `n${i}`, label: `Step ${i}` }));
const links = chain.slice(1).map((node, i) => ({ from: `n${i}`, to: node.id, label: "then" }));
let resize: (() => void) | undefined;

beforeEach(() => {
  fitView.mockClear();
  vi.stubGlobal("ResizeObserver", class {
    constructor(callback: () => void) { resize = callback; }
    observe() { resize?.(); }
    disconnect() {}
  });
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(1170);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(520);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe("DiagramWidget", () => {
  it("wraps a long chain into rows in a wide box, routing the wrap edges round the gap", () => {
    const { container } = render(<DiagramWidget nodes={chain} edges={links} />);
    expect(container.querySelector("[data-diagram]")?.getAttribute("data-direction")).toBe("right");
    const rowsUsed = new Set(seen.props!.nodes.map((node) => node.position.y)).size;
    expect(rowsUsed).toBeGreaterThan(1);
    const wrapEdges = seen.props!.edges.filter((edge) => edge.type === "smoothstep");
    expect(wrapEdges).toHaveLength(rowsUsed - 1);
  });

  it("keeps the direction the model asked for", () => {
    const { container } = render(<DiagramWidget nodes={chain} edges={links} direction="down" />);
    expect(container.querySelector("[data-diagram]")?.getAttribute("data-direction")).toBe("down");
    expect(new Set(seen.props!.nodes.map((node) => node.position.x)).size).toBe(1);
    expect(seen.props!.edges.some((edge) => edge.type)).toBe(false);
  });

  it("fits the drawing again when its box changes size", () => {
    render(<DiagramWidget nodes={chain} edges={links} direction="down" />);
    fitView.mockClear();
    act(() => resize?.());
    expect(fitView).toHaveBeenCalled();
  });
});
