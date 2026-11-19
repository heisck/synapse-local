import type { NormalizedBox } from "../documents/document-types";

export type SceneRect = NormalizedBox;

function rect(x: number, y: number, width: number, height: number): SceneRect {
  return { x, y, width: Math.max(0, width), height: Math.max(0, height) };
}

export function intersectRects(a: SceneRect, b: SceneRect) {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  return rect(x, y, Math.min(a.x + a.width, b.x + b.width) - x, Math.min(a.y + a.height, b.y + b.height) - y);
}

function bounds(node: Element) {
  const { x, y, width, height } = node.getBoundingClientRect();
  return rect(x, y, width, height);
}

function clipped(node: HTMLElement, viewport: SceneRect, box = bounds(node)) {
  let visible = intersectRects(box, viewport);
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    const css = getComputedStyle(parent);
    const box = bounds(parent);
    const clipX = css.overflowX !== "visible", clipY = css.overflowY !== "visible";
    visible = intersectRects(visible, rect(
      clipX ? box.x + parent.clientLeft : visible.x, clipY ? box.y + parent.clientTop : visible.y,
      clipX ? parent.clientWidth : visible.width, clipY ? parent.clientHeight : visible.height,
    ));
  }
  return visible;
}

const area = (r: SceneRect) => r.width * r.height;

/**
 * Where a box comes to rest: its layout position inside the board. The page is measured two frames after a change,
 * while moved boxes are still animating, and their on-screen rectangles then overlap boxes they will never touch.
 */
function restingBounds(el: HTMLElement, board: HTMLElement) {
  const b = board.getBoundingClientRect();
  return rect(b.x + board.clientLeft + el.offsetLeft - board.scrollLeft, b.y + board.clientTop + el.offsetTop - board.scrollTop, el.offsetWidth, el.offsetHeight);
}

/** The model's boxes: where each sits, how much is on screen, whether its content overflows, and any overlap. */
function measureCanvas(surface: HTMLElement, viewport: SceneRect) {
  const board = surface.querySelector<HTMLElement>("[data-canvas-board]");
  if (!board) return undefined;
  const boxes = Array.from(board.querySelectorAll<HTMLElement>("[data-canvas-element]")).map((el) => {
    const box = restingBounds(el, board);
    const body = el.querySelector<HTMLElement>("[data-canvas-body]");
    const coverage = area(box) ? area(clipped(el, viewport, box)) / area(box) : 0;
    const overflowing = Boolean(body && (body.scrollHeight > body.clientHeight + 1 || body.scrollWidth > body.clientWidth + 1));
    return { id: el.dataset.canvasElement ?? "", kind: el.dataset.kind, bounds: box, coverage: +coverage.toFixed(4), overflowing };
  });
  const overlaps: [string, string][] = [];
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
    if (area(intersectRects(a.bounds, b.bounds)) > 1) overlaps.push([a.id, b.id]);
  }));
  return {
    columns: Number(board.querySelector<HTMLElement>("[data-columns]")?.dataset.columns) || undefined,
    scroll: { y: board.scrollTop, maxY: board.scrollHeight - board.clientHeight },
    elements: boxes,
    overlaps,
    /** Boxes not fully on screen: the user has to scroll to see all of them. */
    needScroll: boxes.filter((box) => box.coverage < 0.99).map((box) => box.id),
    overflowing: boxes.filter((box) => box.overflowing).map((box) => box.id),
  };
}

export function measureWorkspaceScene(targetId?: string) {
  const surface = document.querySelector<HTMLElement>("[data-voice-surface]");
  if (!surface) return { status: "workspace_closed" as const };
  const view = window.visualViewport;
  const viewport = rect(view?.offsetLeft ?? 0, view?.offsetTop ?? 0, view?.width ?? innerWidth, view?.height ?? innerHeight);
  const panels = Array.from(surface.querySelectorAll<HTMLElement>("[data-scene-panel]"))
    .map((el) => ({ id: el.dataset.scenePanel, bounds: bounds(el), visible: clipped(el, viewport) }));
  const image = surface.querySelector<HTMLImageElement>("img[data-scene-page]");
  const viewer = surface.querySelector<HTMLElement>("[data-page-viewport]");
  const canvas = measureCanvas(surface, viewport);
  const scene = { units: "CSS pixels", screen: { width: screen.width, height: screen.height }, viewport, panels, ...(canvas ? { canvas } : {}) };
  if (!viewer || !image) return { ...scene, status: "viewer_hidden" as const };
  if (!image.complete || !image.naturalWidth) return { ...scene, status: "image_unavailable" as const };
  const page = bounds(image);
  if (!page.width || !page.height) return { ...scene, status: "image_unavailable" as const };
  const visible = clipped(image, viewport);
  const edges = {
    top: visible.y > page.y + 1, left: visible.x > page.x + 1,
    bottom: visible.y + visible.height < page.y + page.height - 1,
    right: visible.x + visible.width < page.x + page.width - 1,
  };
  const elements = JSON.parse(image.dataset.elements || "[]") as { id: string; box: NormalizedBox }[];
  const projected = elements.filter((e) => !targetId || e.id === targetId).slice(0, 80).map(({id, box}) => {
    const target = rect(page.x + box.x * page.width, page.y + box.y * page.height, box.width * page.width, box.height * page.height);
    const onScreen = intersectRects(target, visible);
    const coverage = target.width * target.height ? onScreen.width * onScreen.height / (target.width * target.height) : 0;
    const overlaps = panels.filter((p) => p.id !== "slide" && p.id !== "viewer" && intersectRects(p.visible, onScreen).width * intersectRects(p.visible, onScreen).height > 0)
      .map((p) => p.id);
    return { id, bounds: target, coverage: +coverage.toFixed(4), overlaps };
  });
  return {
    ...scene, status: "measured" as const, workstationId: image.dataset.workstation, page: Number(image.dataset.scenePage),
    documentSize: { width: Number(image.dataset.docWidth) || image.naturalWidth, height: Number(image.dataset.docHeight) || image.naturalHeight },
    pageBounds: page, visiblePageBounds: visible, clippedEdges: edges,
    zoom: Number(image.dataset.zoom), mode: image.dataset.mode,
    scroll: { x: viewer.scrollLeft, y: viewer.scrollTop, maxX: viewer.scrollWidth - viewer.clientWidth, maxY: viewer.scrollHeight - viewer.clientHeight },
    elements: projected, elementCount: elements.length,
  };
}
