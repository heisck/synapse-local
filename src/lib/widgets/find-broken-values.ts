/**
 * Shown text that a bug wrote (decision 19): `NaN`, `Infinity`, `[object Object]`, and `undefined` or `null` where a
 * value goes ("Total: undefined"), and unrounded float noise ("0.30000000000000004", "2.9999999999"): a sum shown
 * without rounding. Code, maths and hidden text are skipped: a lesson about JavaScript may mean them. A wrong but
 * plausible number can't be caught this way.
 *
 * Uses nothing from outside the function: widget pages run its source text (`brokenValueWatchScript`).
 */
export function findBrokenValues(root: Element, max = 3): string[] {
  const anywhere = /(?:^|[^\w$.])(NaN|-?Infinity|\[object Object\])(?![\w$])/;
  // undefined/null count only as the whole text or as a value after ":" or "=".
  const asValue = /(?:^|[:=]\s*)(undefined|null)\s*$/;
  // Eight zeros or nines in a row after the point, then more digits: 0.1 + 0.2, or 1.1 * 1.1. Zeros count only after a
  // significant digit, so a small value written out (0.0000000001) is not noise, nor are measured values such as
  // 0.000001, 99.999999 or 1.0000002 (2026-12-10 review). Pi's digits never do this.
  const floatNoise = (text: string) => {
    for (const match of text.matchAll(/(?:^|[^\w.])(-?(\d+)\.(\d+))(?![\w.])/g)) {
      const fraction = /[1-9]/.test(match[2]) ? match[3] : match[3].replace(/^0+/, "");
      if (/0{8,}[1-9]|9{8,}\d/.test(fraction)) return match;
    }
    return null;
  };
  const skipped = "pre,code,kbd,samp,script,style,textarea,.katex,[data-code]";
  const hidden = (el: Element | null) => {
    for (let node = el; node; node = node.parentElement) {
      const style = getComputedStyle(node);
      if (node.hasAttribute("hidden") || style.display === "none" || style.visibility === "hidden") return true;
    }
    return false;
  };
  const found: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node && found.length < max; node = walker.nextNode()) {
    const text = (node.nodeValue || "").replace(/\s+/g, " ").trim();
    const match = anywhere.exec(text) || asValue.exec(text) || floatNoise(text);
    const parent = node.parentElement;
    if (!match || !parent || parent.closest(skipped) || /mono/i.test(getComputedStyle(parent).fontFamily) || hidden(parent)) continue;
    const at = Math.max(0, text.indexOf(match[1]) - 40);
    found.push(`${match[1]} in "${at ? "…" : ""}${text.slice(at, at + 80)}${text.length > at + 80 ? "…" : ""}"`);
  }
  return found;
}

/** Watches a widget page: reports broken values after it loads and whenever its content changes (at most every 400 ms). */
export function brokenValueWatchScript(): string {
  return `(() => {
  const findBrokenValues = ${findBrokenValues.toString()};
  let last = "[]", timer;
  const check = () => {
    timer = undefined;
    let values = [];
    try { values = findBrokenValues(document.body); } catch (e) { return; }
    const next = JSON.stringify(values);
    if (next === last) return;
    last = next;
    parent.postMessage({ synapseWidget: 1, type: "broken", values }, "*");
  };
  const later = () => { if (timer === undefined) timer = setTimeout(check, 400); };
  addEventListener("load", () => { later(); new MutationObserver(later).observe(document.body, { childList: true, subtree: true, characterData: true }); });
})();`;
}
