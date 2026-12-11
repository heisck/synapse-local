/**
 * Which words the floating caption shows, like subtitles (owner, 2026-12-11: the reply box "always stuck at the bottom"
 * with the text scrolling word by word looked bad). It shows the sentence being said, with the one before it when both
 * fit, so the eyes stay still: the window moves a sentence at a time, never a word at a time.
 */

export interface CaptionWindow {
  /** First word shown. */
  start: number;
  /** One past the last word shown. */
  end: number;
  /** First word of the sentence being said; words before it in the window are the sentence just said. */
  sentenceStart: number;
}

/** About three lines of a 44rem card at 18px. */
export const CAPTION_MAX_WORDS = 36;

const SENTENCE_END = /[.!?…:]["'”’)\]]*$/;

/** [start, end) word ranges of each sentence. */
export function sentenceRanges(words: readonly string[]): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  let start = 0;
  words.forEach((word, index) => {
    if (SENTENCE_END.test(word) || index === words.length - 1) {
      ranges.push([start, index + 1]);
      start = index + 1;
    }
  });
  return ranges;
}

/**
 * The window for word `current` (null or past the end: the reply's last sentences). A sentence longer than `maxWords`
 * is shown in fixed pieces of `maxWords`, so even then the text moves a piece at a time.
 */
export function captionWindow(words: readonly string[], current: number | null, maxWords = CAPTION_MAX_WORDS): CaptionWindow {
  const ranges = sentenceRanges(words);
  if (!ranges.length) return { start: 0, end: 0, sentenceStart: 0 };
  const at = current === null || current >= words.length ? words.length - 1 : Math.max(0, current);
  const index = ranges.findIndex(([, end]) => at < end);
  const [start, end] = ranges[index];
  if (end - start > maxWords) {
    const piece = Math.floor((at - start) / maxWords);
    const pieceStart = start + piece * maxWords;
    return { start: pieceStart, end: Math.min(end, pieceStart + maxWords), sentenceStart: pieceStart };
  }
  const before = ranges[index - 1];
  if (before && end - before[0] <= maxWords) return { start: before[0], end, sentenceStart: start };
  return { start, end, sentenceStart: start };
}
