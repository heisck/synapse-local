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
