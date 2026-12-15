import { findBrokenValues } from "../widgets/find-broken-values";
import type { NormalizedBox } from "../documents/document-types";
import { describeLiveWidget, waitForLiveWidgetsReady } from "../widgets/live-widgets";
import { measureDrawnExtent } from "../workspace/centre-drawn-content";
import { overlapArea, placeCaptionOnBoard, type CaptionSpot } from "../workspace/pick-caption-spot";

type SceneRect = NormalizedBox;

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

/** A custom widget reports its own (its page is out of reach); any other box is read here. */
function readBrokenValues(el: HTMLElement): string[] {
  const frame = el.querySelector<HTMLElement>("[data-widget-frame]");
  if (!frame) {
    const body = el.querySelector<HTMLElement>("[data-canvas-content]") ?? el.querySelector<HTMLElement>("[data-canvas-body]");
    return body ? findBrokenValues(body) : [];
  }
  try {
    const values: unknown = JSON.parse(frame.dataset.widgetBroken ?? "[]");
    return Array.isArray(values) ? values.filter((value): value is string => typeof value === "string") : [];
  } catch (error) {
    console.warn("[WorkspaceScene] unreadable broken-value list on a widget", { error });
    return [];
  }
}

/** Below this share of a box's drawing hidden, the card is not worth a word to the model. */
const CAPTION_HIDES_SHARE = 0.05;
/** A control at least this much under the card is covered: the learner cannot see or press it. */
const CAPTION_COVERS_SHARE = 0.5;
/** What the learner can press or type into inside our own boxes (a widget's frame reports its own drawing only). */
const CONTROLS = "button, input, select, textarea, [role=button], a[href]";

/** What a control says, for the model: its label, else its words, else its placeholder. */
function controlName(control: HTMLElement) {
  const name = control.getAttribute("aria-label") || control.textContent?.trim() || control.getAttribute("placeholder") || control.tagName.toLowerCase();
  return name.replace(/\s+/g, " ").slice(0, 40);
}

/**
 * Where the reply card will sit once it settles, its size, the share of each box's drawing it hides, and any control
 * it covers (owner, 2026-12-12: the model should know when its words cover what it shows; Astra review: a small button
 * fully hidden is a tiny share of its box). Placed as the board places it, with the board's focus, since the card
 * itself moves a moment after the boxes do.
 */
function measureCaption(board: HTMLElement) {
  const area = board.parentElement;
  const card = area?.querySelector<HTMLElement>("[data-scene-panel=response]");
  if (!area || !card) return undefined;
  const focus = board.dataset.captionFocus?.split(" ").filter(Boolean) ?? [];
  const placed = placeCaptionOnBoard(area, board, card, measureDrawnExtent, focus, card.dataset.captionSpot as CaptionSpot | undefined);
  if (!placed) return undefined;
  const hides = placed.drawn
    .filter((drawn) => drawn.id && !drawn.frame && drawn.width * drawn.height > 0)
    .map((drawn) => ({ id: drawn.id!, share: +(overlapArea(placed.rect, drawn) / (drawn.width * drawn.height)).toFixed(2) }))
    .filter((hidden) => hidden.share >= CAPTION_HIDES_SHARE);
  const space = area.getBoundingClientRect();
  const covers = Array.from(board.querySelectorAll<HTMLElement>("[data-canvas-element]:not([data-waiting])")).flatMap((box) =>
    // A box still waiting to draw in is reported as waiting; its controls are not on screen yet.
    Array.from(box.querySelectorAll<HTMLElement>(CONTROLS)).flatMap((control) => {
      const at = control.getBoundingClientRect();
      const rect = { left: at.left - space.left, top: at.top - space.top, width: at.width, height: at.height };
      const size = rect.width * rect.height;
      return size > 0 && overlapArea(placed.rect, rect) / size >= CAPTION_COVERS_SHARE ? [{ id: box.dataset.canvasElement ?? "", control: controlName(control) }] : [];
    })).slice(0, 5);
  return {
    spot: placed.spot, width: Math.round(placed.rect.width), height: Math.round(placed.rect.height),
    ...(hides.length ? { hides } : {}), ...(covers.length ? { covers } : {}),
  };
}

/** The model's boxes: where each sits, how much is on screen, whether its content overflows, and any overlap. */
function measureCanvas(surface: HTMLElement, viewport: SceneRect) {
  const board = surface.querySelector<HTMLElement>("[data-canvas-board]");
  if (!board) return undefined;
  const boxes = Array.from(board.querySelectorAll<HTMLElement>("[data-canvas-element]")).map((el) => {
    const box = restingBounds(el, board);
    const body = el.querySelector<HTMLElement>("[data-canvas-body]");
    const coverage = area(box) ? area(clipped(el, viewport, box)) / area(box) : 0;
    // A custom widget scrolls inside its iframe, which reports its own content size.
    const overflowing = Boolean(el.querySelector("[data-widget-overflow]") || (body && (body.scrollHeight > body.clientHeight + 1 || body.scrollWidth > body.clientWidth + 1)));
    const id = el.dataset.canvasElement ?? "";
    const errors = [
      ...Array.from(el.querySelectorAll<HTMLElement>("[data-widget-error], [data-media-error]"), (node) => node.dataset.widgetError ?? node.dataset.mediaError ?? ""),
      // Still in the page (React has not swapped in the error yet) but already failed:
      ...Array.from(el.querySelectorAll<HTMLImageElement>("img[data-canvas-media]")).filter((img) => img.complete && !img.naturalWidth).map((img) => `Image could not load: ${img.src}`),
      ...Array.from(el.querySelectorAll<HTMLVideoElement>("video[data-canvas-media]")).filter((video) => video.error || video.networkState === HTMLMediaElement.NETWORK_NO_SOURCE).map((video) => `Video could not load: ${video.currentSrc || video.src}`),
    ].filter(Boolean);
    const brokenValues = readBrokenValues(el);
    const liveWidgetId = el.dataset.widgetLiveId || id;
    const widget = { ...describeLiveWidget(liveWidgetId), ...(errors.length ? { errors } : {}), ...(brokenValues.length ? { brokenValues } : {}) };
    // How large the content is drawn, and how much of the box's height it uses (an empty-looking box is a wasted box).
    const fitScale = Number(body?.dataset.fitScale) || undefined;
    const content = body?.querySelector<HTMLElement>("[data-canvas-content]");
    const bodyHeight = body?.getBoundingClientRect().height ?? 0;
    const contentFill = content && bodyHeight ? +Math.min(1, content.getBoundingClientRect().height / bodyHeight).toFixed(2) : undefined;
    return {
      id, kind: el.dataset.kind, bounds: box, coverage: +coverage.toFixed(4), overflowing,
      // Laid out but not drawn until the voice reaches it (Astra review: it was reported as if on screen).
      ...(el.hasAttribute("data-waiting") ? { waiting: true } : {}),
      ...(fitScale ? { fitScale } : {}), ...(contentFill !== undefined ? { contentFill } : {}),
      ...(Object.keys(widget).length ? { widget } : {}),
    };
  });
  const overlaps: [string, string][] = [];
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => {
    if (area(intersectRects(a.bounds, b.bounds)) > 1) overlaps.push([a.id, b.id]);
  }));
  const caption = measureCaption(board);
  return {
    board: { width: board.clientWidth, height: board.clientHeight },
    ...(caption ? { caption } : {}),
    columns: Number(board.querySelector<HTMLElement>("[data-columns]")?.dataset.columns) || undefined,
    scroll: { y: board.scrollTop, maxY: board.scrollHeight - board.clientHeight },
    elements: boxes,
    overlaps,
    /** Boxes not fully on screen: the user has to scroll to see all of them. */
    needScroll: boxes.filter((box) => box.coverage < 0.99).map((box) => box.id),
    overflowing: boxes.filter((box) => box.overflowing).map((box) => box.id),
    /** Widgets that failed to draw or threw: the model should fix these. */
    problems: boxes.filter((box) => box.widget?.errors).map((box) => ({ id: box.id, errors: box.widget!.errors })),
  };
}

/** Two frames let React paint a board change. Hidden tabs pause frames, so never wait on them indefinitely. */
export function waitForNextPaint(): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      cancelAnimationFrame(frame);
      resolve();
    }, 100);
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => { clearTimeout(timer); resolve(); });
    });
  });
}

/** The tutor needs the painted board, including widget commands and failed media, before its next change. */
export async function waitForSceneToSettle(signal: AbortSignal, root: ParentNode = document): Promise<void> {
  await waitForNextPaint();
  if (signal.aborted) return;
  await Promise.all([waitForCanvasMedia(root, signal), waitForLiveWidgetsReady(1500, signal)]);
}

function waitForCanvasMedia(root: ParentNode, signal: AbortSignal): Promise<void> {
  const media = Array.from(root.querySelectorAll<HTMLImageElement | HTMLVideoElement>("[data-canvas-board] [data-canvas-media]"));
  const pending = media.filter((item) => (item instanceof HTMLImageElement ? !item.complete : item.readyState < HTMLMediaElement.HAVE_METADATA && !item.error));
  if (!pending.length) return Promise.resolve();
  return new Promise((resolve) => {
    const listeners = new AbortController();
    const finish = () => {
      clearTimeout(timer);
      listeners.abort();
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, 4000);
    signal.addEventListener("abort", finish, { once: true });
    const waiting = new Set(pending);
    for (const item of pending) {
      const settled = () => {
        waiting.delete(item);
        if (!waiting.size) finish();
      };
      for (const event of ["load", "loadedmetadata", "error"]) item.addEventListener(event, settled, { signal: listeners.signal });
    }
  });
}

export function measureWorkspaceScene(targetId?: string, surfaceRoot?: HTMLElement | null) {
  const surface = surfaceRoot ?? document.querySelector<HTMLElement>("[data-voice-surface]");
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
