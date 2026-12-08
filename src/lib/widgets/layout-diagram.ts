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
 * "down" stacks layers top to bottom, "right" left to right.
 */
export function layoutDiagram(nodes: DiagramNodeInput[], edges: DiagramEdgeInput[], direction: "down" | "right" = "down") {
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
  const positions = new Map<string, { x: number; y: number }>();
  layers.forEach((layer, level) => layer.forEach((id, i) => {
    const offset = i - (layer.length - 1) / 2;
    positions.set(id, direction === "down"
      ? { x: offset * DIAGRAM_SPACING.across, y: level * layerStep }
      : { x: level * layerStep, y: offset * DIAGRAM_SPACING.along });
  }));
  return positions;
}
