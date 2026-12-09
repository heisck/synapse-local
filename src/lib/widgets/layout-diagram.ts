export interface DiagramNodeInput { id: string }
export interface DiagramEdgeInput { from: string; to: string; label?: string }

export const DIAGRAM_SPACING = { across: 170, along: 110 } as const;
/** Node box width on screen (DiagramWidget), and the width of one character of an 11 px edge label, with margins. */
export const DIAGRAM_NODE_WIDTH = 130;
const LABEL_CHAR_PX = 6.5;
const LABEL_MARGIN_PX = 28;

/**
 * Layered layout for trees and small graphs (instead of adding dagre): each node's layer is its distance from the
 * nearest root (a node nothing points to), and each layer is centred. Cycles and unreachable parts start new roots.
 * "down" stacks layers top to bottom, "right" left to right. Left to right, `rows` above 1 wraps the layers into that
 * many rows that read like text (a seven-step chain in a wide box: three steps, three steps, one).
 */
export function layoutDiagram(nodes: DiagramNodeInput[], edges: DiagramEdgeInput[], direction: "down" | "right" = "down", rows = 1) {
  const ids = nodes.map((node) => node.id);
  const children = new Map(ids.map((id) => [id, [] as string[]]));
  const pointedAt = new Set<string>();
  for (const { from, to } of edges) {
    if (!children.has(from) || !children.has(to) || from === to) continue;
    children.get(from)!.push(to);
    pointedAt.add(to);
  }
  const depth = new Map<string, number>();
  const visit = (roots: string[]) => {
    const queue = roots.filter((id) => !depth.has(id));
    queue.forEach((id) => depth.set(id, 0));
    for (let i = 0; i < queue.length; i++) {
      for (const next of children.get(queue[i])!) {
        if (depth.has(next)) continue;
        depth.set(next, depth.get(queue[i])! + 1);
        queue.push(next);
      }
    }
  };
  visit(ids.filter((id) => !pointedAt.has(id)));
  for (const id of ids) if (!depth.has(id)) visit([id]);

  const layers: string[][] = [];
  for (const id of ids) (layers[depth.get(id)!] ??= []).push(id);
  // Left to right, edge labels sit in the gap between layers: widen it to fit the longest label, or the label hides
  // under the next box (2026-12-08 eval: "goes into" and "translates" were cut off between 40 px gaps).
  const longestLabel = Math.max(0, ...edges.map((edge) => edge.label?.length ?? 0));
  const layerStep = direction === "right"
    ? Math.max(DIAGRAM_SPACING.across, DIAGRAM_NODE_WIDTH + LABEL_MARGIN_PX + Math.ceil(longestLabel * LABEL_CHAR_PX))
    : DIAGRAM_SPACING.along;
  const perRow = Math.ceil(layers.length / Math.max(1, Math.min(rows, layers.length)));
  // A wrapped row is as tall as its widest layer, plus one gap.
  const rowHeight = (Math.max(1, ...layers.map((layer) => layer.length)) + 1) * DIAGRAM_SPACING.along;
  const positions = new Map<string, { x: number; y: number }>();
  layers.forEach((layer, level) => layer.forEach((id, i) => {
    const offset = i - (layer.length - 1) / 2;
    positions.set(id, direction === "down"
      ? { x: offset * DIAGRAM_SPACING.across, y: level * layerStep }
      : { x: (level % perRow) * layerStep, y: Math.floor(level / perRow) * rowHeight + offset * DIAGRAM_SPACING.along });
  }));
  return positions;
}

/** About how tall a node box is on screen (one or two lines of 13 px text with padding). */
const DIAGRAM_NODE_HEIGHT = 44;
/** Past this zoom the boxes only get bigger, not clearer, so a layout that would reach it gains nothing more. */
const DIAGRAM_ENOUGH_ZOOM = 1.5;

export interface DiagramLayoutChoice { direction: "down" | "right"; rows: number }

/**
 * The layout that draws the diagram largest in its box, for when the model gave no direction (2026-12-09 round 4: a
 * seven-step chain ran top to bottom down the middle of a wide box, small and cut off). Tries top-down, then left to
 * right in 1 row, 2 rows and so on; a later choice must be clearly larger (10%) to win, so plain layouts are kept
 * when they are as good.
 */
export function pickDiagramLayout(nodes: DiagramNodeInput[], edges: DiagramEdgeInput[], box: { width: number; height: number }): DiagramLayoutChoice {
  const plain: DiagramLayoutChoice = { direction: "down", rows: 1 };
  if (!(box.width > 0 && box.height > 0) || !nodes.length) return plain;
  const zoomFor = ({ direction, rows }: DiagramLayoutChoice) => {
    const points = [...layoutDiagram(nodes, edges, direction, rows).values()];
    const width = Math.max(...points.map((p) => p.x)) - Math.min(...points.map((p) => p.x)) + DIAGRAM_NODE_WIDTH;
    const height = Math.max(...points.map((p) => p.y)) - Math.min(...points.map((p) => p.y)) + DIAGRAM_NODE_HEIGHT;
    return Math.min(DIAGRAM_ENOUGH_ZOOM, box.width / width, box.height / height);
  };
  const layers = new Set([...layoutDiagram(nodes, edges, "right").values()].map((p) => p.x)).size;
  let best = plain, bestZoom = zoomFor(plain);
  for (let rows = 1; rows <= Math.min(layers, 6); rows += 1) {
    const choice: DiagramLayoutChoice = { direction: "right", rows };
    const zoom = zoomFor(choice);
    if (zoom > bestZoom * 1.1) { best = choice; bestZoom = zoom; }
  }
  return best;
}
