/**
 * Shown text that a bug wrote (decision 19): `NaN`, `Infinity`, `[object Object]`, and `undefined` or `null` where a
 * value goes ("Total: undefined"). Code, maths and hidden text are skipped: a lesson about JavaScript may mean them.
 * A wrong but plausible number can't be caught this way.
 *
 * Uses nothing from outside the function: widget pages run its source text (`brokenValueWatchScript`).
 */
export function findBrokenValues(root: Element, max = 3): string[] {
  const anywhere = /(?:^|[^\w$.])(NaN|-?Infinity|\[object Object\])(?![\w$])/;
  // undefined/null count only as the whole text or as a value after ":" or "=".
  const asValue = /(?:^|[:=]\s*)(undefined|null)\s*$/;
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
    const match = anywhere.exec(text) || asValue.exec(text);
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
