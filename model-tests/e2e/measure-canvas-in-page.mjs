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
 * - nanShown: boxes showing NaN, undefined or Infinity (widgets: the number check's data-widget-broken);
 * - quizFaults: quiz boxes whose options are stretched past their words, stacked when they fit side by side, or whose
 *   question, options or feedback are off centre (owner, 2026-12-10 recordings).
 */
export function scoreLayoutInPage() {
  const board = document.querySelector("[data-canvas-board]");
  if (!board) return { covered: 0, cutOff: [], nanShown: [] };
  const view = board.getBoundingClientRect();
  const width = board.clientWidth, height = board.clientHeight;
  let area = 0;
  const cutOff = [], nanShown = [], quizFaults = [];
  for (const el of board.querySelectorAll("[data-canvas-element]")) {
    const id = el.dataset.canvasElement;
    const b = el.getBoundingClientRect();
    const w = Math.max(0, Math.min(b.right, view.left + width) - Math.max(b.left, view.left));
    const h = Math.max(0, Math.min(b.bottom, view.top + height) - Math.max(b.top, view.top));
    area += w * h;
    if ([...el.querySelectorAll("[data-canvas-body]")].some((body) => body.scrollHeight > body.clientHeight + 1) || el.querySelector("[data-widget-overflow]")) cutOff.push(id);
    const text = [...el.querySelectorAll("*")].filter((n) => !n.closest("iframe") && n.childNodes.length).map((n) => [...n.childNodes].filter((c) => c.nodeType === 3).map((c) => c.textContent).join(" ")).join(" ");
    if (el.querySelector("[data-widget-broken]") || /\b(NaN|undefined|Infinity)\b/.test(text)) nanShown.push(id);
    const quiz = el.querySelector("[data-quiz-question]");
    if (quiz) {
      const fault = (why) => quizFaults.push(`${id}: ${why}`);
      const group = quiz.querySelector("[role=group]");
      const options = group ? [...group.querySelectorAll("button")] : [];
      const centre = (n) => { const r = n.getBoundingClientRect(); return r.left + r.width / 2; };
      const middle = centre(quiz);
      for (const option of options) {
        const range = document.createRange();
        range.selectNodeContents(option);
        const words = range.getBoundingClientRect().width;
        const style = getComputedStyle(option);
        // The board zooms boxes: on-screen sizes are scaled, computed padding is not.
        const shown = option.getBoundingClientRect().width, scale = option.offsetWidth ? shown / option.offsetWidth : 1;
        const room = (parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth)) * scale;
        if (shown > words + room + 2 * scale) fault(`option "${option.textContent.trim()}" is wider than its words`);
      }
      if (group && options.length > 1) {
        const gap = parseFloat(getComputedStyle(group).columnGap) || 0;
        // Layout pixels on both sides; the room is the quiz's own width, since a stacked group shrinks to its widest option.
        const total = options.reduce((sum, o) => sum + o.offsetWidth, 0) + gap * (options.length - 1);
        const quizStyle = getComputedStyle(quiz);
        const room = quiz.clientWidth - parseFloat(quizStyle.paddingLeft) - parseFloat(quizStyle.paddingRight);
        const rows = new Set(options.map((o) => Math.round(o.getBoundingClientRect().top))).size;
        if (total <= room && rows > 1) fault("options stack although they fit side by side");
        if (Math.abs(centre(group) - middle) > 3) fault("options are off centre");
        const first = options[0].getBoundingClientRect(), last = options[options.length - 1].getBoundingClientRect();
        if (rows === 1 && Math.abs((first.left + last.right) / 2 - middle) > 3) fault("the row of options is off centre");
      }
      const feedback = quiz.querySelector("[role=status]");
      if (feedback && feedback.textContent.trim() && Math.abs(centre(feedback) - middle) > 3) fault("feedback is off centre");
    }
  }
  return { covered: width && height ? Math.round((area / (width * height)) * 100) / 100 : 0, cutOff, nanShown, quizFaults };
}

/** A widget a learner can only use by typing (text or number fields and no button, slider, choice or select): they talk, so it stalls them. */
export function isTypingOnlyWidget(element) {
  if (element.kind !== "widget") return false;
  const html = element.content ?? "";
  const typing = /<textarea\b|<input\b(?![^>]*\btype\s*=\s*["']?(range|checkbox|radio|button|submit|color|hidden)\b)/i.test(html);
  const other = /<button\b|<select\b|<input\b[^>]*\btype\s*=\s*["']?(range|checkbox|radio|button|submit|color)\b|\bonclick\b|addEventListener\(\s*["'](click|pointer)/i.test(html);
  return typing && !other;
}
