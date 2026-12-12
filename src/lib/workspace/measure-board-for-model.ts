import type { BoardSize } from "@/lib/tools/workspace-tools";

/** The parser refuses more; a board this full is already past what the model can lay out well. */
const MAX_MEASURED_BOXES = 24;

/**
 * The space the boxes get, read when a request is sent: the board when boxes are showing, else the whole voice surface
 * they would fill. With `withBoxes`, also each box's resting size (offsetWidth/Height ignore the layout glide's
 * transform, so a box mid-move reports where it lands). A request after a resize or a chained reply therefore describes
 * the screen as it is, not as the turn began (p4g: the builder planned for a board it was never told).
 */
export function measureBoardForModel(root: ParentNode = document, withBoxes = true): BoardSize | null {
  const node = root.querySelector<HTMLElement>("[data-canvas-board]") ?? root.querySelector<HTMLElement>("[data-voice-surface]");
  if (!node || node.clientWidth < 1 || node.clientHeight < 1) return null;
  const board: BoardSize = { width: node.clientWidth, height: node.clientHeight };
  if (!withBoxes || !node.matches("[data-canvas-board]")) return board;
  const boxes = [...node.querySelectorAll<HTMLElement>("[data-canvas-element]")]
    .map((box) => ({ id: box.dataset.canvasElement ?? "", width: box.offsetWidth, height: box.offsetHeight }))
    .filter((box) => /^[\w-]{1,64}$/.test(box.id) && box.width >= 1 && box.height >= 1)
    .slice(0, MAX_MEASURED_BOXES);
  return boxes.length ? { ...board, boxes } : board;
}
