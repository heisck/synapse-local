export function measure() {
  const r = (el) => { const b = el.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };
  const boxes = [...document.querySelectorAll("[data-canvas-element]")].map((el) => ({ id: el.dataset.canvasElement, ...r(el),
    overflow: (() => { const body = el.querySelector("[data-canvas-body]"); return body.scrollHeight > body.clientHeight + 1; })() }));
  const overlaps = [];
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => { if (a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1) overlaps.push([a.id, b.id]); }));
  const board = document.querySelector("[data-canvas-board]");
  return { boxes, overlaps, board: board && r(board), boardScroll: board && board.scrollHeight - board.clientHeight,
    controlsVisible: document.querySelector("[data-testid=voice-controls]")?.dataset.visible,
    pageScrollX: document.documentElement.scrollWidth > innerWidth, viewport: [innerWidth, innerHeight] };
}

/**
 * How well the boxes use the screen (chunk 23), run in the page:
 * - covered: the share of the visible board the boxes cover (gaps between boxes count as uncovered);
 * - cutOff: boxes whose content doesn't fit (it scrolls inside the box, or a widget is taller than its frame);
 * - nanShown: boxes showing NaN, undefined or Infinity (widgets: the number check's data-widget-broken).
 */
export function scoreLayoutInPage() {
  const board = document.querySelector("[data-canvas-board]");
  if (!board) return { covered: 0, cutOff: [], nanShown: [] };
  const view = board.getBoundingClientRect();
  const width = board.clientWidth, height = board.clientHeight;
  let area = 0;
  const cutOff = [], nanShown = [];
  for (const el of board.querySelectorAll("[data-canvas-element]")) {
    const id = el.dataset.canvasElement;
    const b = el.getBoundingClientRect();
    const w = Math.max(0, Math.min(b.right, view.left + width) - Math.max(b.left, view.left));
    const h = Math.max(0, Math.min(b.bottom, view.top + height) - Math.max(b.top, view.top));
    area += w * h;
    if ([...el.querySelectorAll("[data-canvas-body]")].some((body) => body.scrollHeight > body.clientHeight + 1) || el.querySelector("[data-widget-overflow]")) cutOff.push(id);
    const text = [...el.querySelectorAll("*")].filter((n) => !n.closest("iframe") && n.childNodes.length).map((n) => [...n.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent).join(" ")).join(" ");
    if (el.querySelector("[data-widget-broken]") || /\b(NaN|undefined|Infinity)\b/.test(text)) nanShown.push(id);
  }
  return { covered: width && height ? Math.round((area / (width * height)) * 100) / 100 : 0, cutOff, nanShown };
}

/** A widget a learner can only use by typing (text or number fields and no button, slider, choice or select): they talk, so it stalls them. */
export function isTypingOnlyWidget(element) {
  if (element.kind !== "widget") return false;
  const html = element.content ?? "";
  const typing = /<textarea\b|<input\b(?![^>]*\btype\s*=\s*["']?(range|checkbox|radio|button|submit|color|hidden)\b)/i.test(html);
  const other = /<button\b|<select\b|<input\b[^>]*\btype\s*=\s*["']?(range|checkbox|radio|button|submit|color)\b|\bonclick\b|addEventListener\(\s*["'](click|pointer)/i.test(html);
  return typing && !other;
}
