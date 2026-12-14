/**
 * Splits streamed or complete provider replies into speakable chunks for Pocket TTS.
 *
 * Ported from Synapse (`speechFeed.ts` and `tts.ts`) so both streaming deltas
 * (Claude Code, Antigravity) and whole-message replies (Codex) share one splitter.
 */

/** Below the Pocket TTS helper's 2,000-character request cap so long replies never cut off silently. */
export const MAX_SPEECH_CHUNK_CHARS = 900;

const SCREEN_BLOCK =
  /```[\s\S]*?```|~~~[\s\S]*?~~~|\$\$[\s\S]*?\$\$|\\\[[\s\S]*?\\\]|(?:^[ \t]*\|.*\|[ \t]*(?:\n|$))+/gm;
const UNCLOSED_FENCE_AT_EOF = /(?:```|~~~)[\s\S]*$/;
const TRAILING_TABLE_LINE = /(?:^|\n)[ \t]*\|[^\n]*$/;

/** Marks a list item's line once its bullet is gone, so it never runs into the line before. */
const LIST_ITEM_MARK = "\u0000";

function findEarliestUnclosedScreenMarker(text: string): number {
  let earliest = text.length;
  for (const marker of ["```", "~~~", "$$", "\\["]) {
    const index = text.indexOf(marker);
    if (index >= 0 && index < earliest) earliest = index;
  }
  const tableMatch = TRAILING_TABLE_LINE.exec(text);
  if (tableMatch) {
    const lineStart = tableMatch[0].startsWith("\n") ? tableMatch.index + 1 : tableMatch.index;
    if (lineStart < earliest) earliest = lineStart;
  }
  return earliest;
}

function extractScreenBlocks(text: string, streaming: boolean): { spoken: string; shown: string } {
  const shown: string[] = [];
  let spoken = text.replace(SCREEN_BLOCK, (block) => {
    shown.push(block.trim());
    return " ";
  });

  if (streaming) {
    const cut = findEarliestUnclosedScreenMarker(spoken);
    if (cut < spoken.length) spoken = spoken.slice(0, cut);
  } else {
    spoken = spoken.replace(UNCLOSED_FENCE_AT_EOF, (block) => {
      shown.push(block.trim());
      return " ";
    });
  }

  const normalized = spoken.replace(/[ \t]+/g, " ").replace(/\s*\n\s*/g, "\n");
  return {
    spoken: streaming ? normalized.trimStart() : normalized.trim(),
    shown: shown.join("\n\n"),
  };
}

/** Moves code fences, display maths, and Markdown tables to `shown`, leaving only prose in `spoken`. */
export function splitForScreen(text: string): { spoken: string; shown: string } {
  return extractScreenBlocks(text, false);
}

function spokenMaths(tex: string): string {
  return tex
    .replace(/\\d?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, " $1 over $2 ")
    .replace(/\\sqrt\s*\{([^{}]*)\}/g, " the square root of $1 ")
    .replace(/\^\s*(?:\{2\}|2(?![\w]))/g, " squared ")
    .replace(/\^\s*(?:\{3\}|3(?![\w]))/g, " cubed ")
    .replace(/\^\s*\{([^{}]*)\}|\^\s*(\w)/g, (_m, group?: string, single?: string) => ` to the power of ${group ?? single} `)
    .replace(/_\s*\{([^{}]*)\}|_\s*(\w)/g, (_m, group?: string, single?: string) => ` sub ${group ?? single} `)
    .replace(/\\(?:cdot|times)/g, " times ")
    .replace(/\\div/g, " divided by ")
    .replace(/\\pm/g, " plus or minus ")
    .replace(/\s*\+\s*/g, " plus ")
    .replace(/(?<=[\w)}])\s*-\s*(?=[\w(\\{])/g, " minus ")
    .replace(/\\(?:neq|ne)\b/g, " is not equal to ")
    .replace(/\\(?:leq|le)\b/g, " is less than or equal to ")
    .replace(/\\(?:geq|ge)\b/g, " is greater than or equal to ")
    .replace(/\\(?:approx)\b/g, " is about ")
    .replace(/\\(pi|theta|alpha|beta|gamma|delta|lambda|mu|sigma|omega)\b/g, " $1 ")
    .replace(/\\[a-zA-Z]+/g, " ")
    .replace(/[{}]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Strips off-voice source citations (`[1]`, `(source: ...)`) and leaked tool-call markup from spoken text. */
export function stripOffVoiceTokens(text: string): string {
  return text
    .replace(/<tool_call>[\s\S]*?<\/tool_call>/gi, " ")
    .replace(/\s*\[(?:\d+(?:\s*,\s*\d+)*|source:[^\]]+)\]/gi, "")
    .replace(/\s*\((?:source|citation|ref):[^)]+\)/gi, "");
}

/** Strips Markdown syntax and normalizes inline maths, lists, headings, and URLs for natural speech. */
export function toSpeakableText(text: string): string {
  return stripOffVoiceTokens(text)
    .replace(/\\\(([\s\S]*?)\\\)|\$(?!\s)([^$\n]+?)(?<!\s)\$/g, (whole, paren: string | undefined, dollar: string | undefined, at: number, full: string) => {
      // Leave prices like "$5-$10" or "US$5" intact so the voice says dollars.
      if (dollar !== undefined && (/[A-Za-z]$/.test(full.slice(0, at)) || /^[\d.,\s]*[-–]?\s*$/.test(dollar))) {
        return whole;
      }
      return ` ${spokenMaths(paren ?? dollar ?? "")} `;
    })
    // List markers go first, so an indented "  * item" is never read as the times sign below (review).
    .replace(/^[ \t]*[-*+][ \t]+/gm, LIST_ITEM_MARK)
    .replace(/(\d)[ \t]*\*[ \t]*(\d)/g, "$1 times $2")
    // A star that stands alone or joins two words is the times sign, not emphasis: the strip below turned Haiku's
    // "+ and * are grouped by precedence" into "+ and are grouped" (r6 eval).
    .replace(/(?<=[ \t])\*(?=[ \t])|(?<=\w)\*(?=\w)/g, (_, at: number, full: string) => (/\w$/.test(full.slice(0, at)) ? " times " : "times"))
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/[^\s]+/g, "link")
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/^[ \t]*>+[ \t]?/gm, "")
    .replace(/(^|[^\w])(__?)([^\s_](?:[^\n]*?[^\s_])?)\2(?=[^\w]|$)/g, "$1$3")
    .replace(/[*~#]/g, "")
    .split("\n")
    .map((line) => line.trim().replace(/^(\d{1,3})[.)]\s+/, "$1, "))
    .filter((line) => line && !/^[-=_]{3,}$/.test(line) && !/^\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-*:?\s*$/.test(line))
    .map((line) =>
      /^\|.*\|$/.test(line)
        ? line.slice(1, -1).split("|").map((cell) => cell.trim()).filter(Boolean).join(", ").replace(/^(?=.)/, LIST_ITEM_MARK)
        : line
    )
    .filter(Boolean)
    .map((line) => line.replace(/:$/, "."))
    .map((line, index, lines) =>
      /[.!?:;,]["')\]]*$/.test(line) || /^[a-z]/.test(lines[index + 1] ?? "") ? line : `${line}.`
    )
    .map((line) => line.replace(LIST_ITEM_MARK, ""))
    .join(" ")
    .replace(/\s+/g, " ")
    .replace(/ (?=[,.;:!?])/g, "")
    .trim();
}

/** Short forms whose full stop does not end the sentence. */
const SENTENCE_GOES_ON = /(?:^|[^\w.])(?:e\.g|i\.e|vs|cf|fig|approx|eq|dr|mr|mrs)\.$/i;

/** Returns the end index of the last complete sentence in `text`, or 0 when none is complete yet. */
export function lastSentenceEnd(text: string): number {
  if (/[.!?]["')\]]*\s*$/.test(text)) return text.length;
  let end = 0;
  for (const match of text.matchAll(/[.!?]["')\]]*\s+|\n+/g)) {
    // "e.g. books" goes on: a voice cut there would pause mid-sentence (phase 7 chunk 5).
    if (match[0][0] === "." && SENTENCE_GOES_ON.test(text.slice(0, match.index + 1))) continue;
    end = match.index + match[0].length;
  }
  return end;
}

function capPieces(pieces: string[], maxChars: number): string[] {
  return pieces.flatMap((piece) => {
    const out: string[] = [];
    let rest = piece;
    while (rest.length > maxChars) {
      const space = rest.lastIndexOf(" ", maxChars);
      const cut = space > maxChars / 2 ? space : maxChars;
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest && /[\p{L}\p{N}]/u.test(rest)) out.push(rest);
    return out;
  });
}

function groupSpeakableSentences(clean: string, maxChunkChars: number): string[] {
  const sentences = clean.match(/[^.!?]+[.!?]+(?:["')\]]+)?\s*|[^.!?]+$/g) ?? [clean];
  const chunks: string[] = [];
  let buffer = "";

  for (const sentence of sentences) {
    if ((buffer + sentence).length > maxChunkChars && buffer.trim()) {
      chunks.push(buffer.trim());
      buffer = sentence;
    } else {
      buffer += sentence;
    }
  }
  if (buffer.trim()) chunks.push(buffer.trim());

  return capPieces(chunks.filter(Boolean), maxChunkChars);
}

/**
 * Splits a clean speech block into short sentence groups (~160 chars) so Pocket TTS
 * emits `M` unit marks for word-level read-along without splitting prosody per word.
 */
export function splitSpeechUnits(block: string, targetUnitChars = 160): string[] {
  if (!Number.isFinite(targetUnitChars) || targetUnitChars < 1) {
    throw new RangeError(`targetUnitChars must be at least 1 (got ${targetUnitChars}).`);
  }
  const trimmed = block.trim();
  if (!trimmed || !/[\p{L}\p{N}]/u.test(trimmed)) return [];
  return groupSpeakableSentences(trimmed, Math.floor(targetUnitChars));
}

/** A fresh timing mark at each sentence lets a listener think before the next explanation starts. */
export function lessonSpeechUnits(block: string): string[] {
  const units: string[] = [];
  let start = 0;
  for (const match of block.matchAll(/[.!?]+["')\]]*\s+/g)) {
    const end = match.index + match[0].length;
    if (SENTENCE_GOES_ON.test(block.slice(start, end).trim())) continue;
    units.push(...splitSpeechUnits(block.slice(start, end)));
    start = end;
  }
  units.push(...splitSpeechUnits(block.slice(start)));
  // The helper accepts at most 64 timing marks, even for a list of very short sentences.
  return units.length > 64 ? splitSpeechUnits(block) : units;
}

export function lessonBreathSeconds(previous: string, pace: "slow" | "gentle" | "original"): number {
  if (pace === "original") return 0;
  if (/\?["')\]]*$/.test(previous)) return pace === "slow" ? 1.8 : 1.25;
  if (/[.!]["')\]]*$/.test(previous)) return pace === "slow" ? 0.65 : 0.38;
  return 0;
}

/**
 * Turns a reply (or reply segment) into ordered, speakable chunks of at most `maxChunkChars`.
 * Code blocks, display maths, and Markdown tables are omitted from speech.
 */
export function splitReplyIntoSpeechChunks(
  text: string,
  maxChunkChars = MAX_SPEECH_CHUNK_CHARS,
): string[] {
  if (!Number.isFinite(maxChunkChars) || maxChunkChars < 1) {
    throw new RangeError(`maxChunkChars must be at least 1 (got ${maxChunkChars}).`);
  }
  const { spoken } = splitForScreen(text);
  if (!spoken) return [];
  const clean = toSpeakableText(spoken);
  if (!clean || !/[\p{L}\p{N}]/u.test(clean)) return [];
  return groupSpeakableSentences(clean, Math.floor(maxChunkChars));
}

/**
 * Buffers a streaming reply (incremental deltas via `push`, or full text via `update`) and
 * yields cleaned, bounded speech chunks as sentences complete.
 */
export class SpeechFeed {
  private readonly maxChunkChars: number;
  private raw = "";
  private spoken = "";
  private shown = "";
  private queued = 0;
  private finished = false;
  private stuck = false;
  /** Ready chunks, each with how far into the spoken text it reaches (shared out by length within one cut). */
  private pendingChunks: Array<{ text: string; upTo: number }> = [];
  private lastTakenUpTo = 0;
  private skipCount = 0;
  /** After a skip part-way through a sentence, the rest of that sentence is dropped too. */
  private dropToSentenceEnd = false;
  private waiting: Array<() => void> = [];
  /** Positions in the spoken text where a screen change waits for the voice: no chunk runs past one (phase 7 chunk 1). */
  private cues: number[] = [];
  /** Closed gates: the voice says nothing past one until it opens (phase 8 decision 11: a part not built yet). */
  private gates = new Set<number>();
  /** Called when a cut up to a cue holds nothing to say (a stray quote or Markdown mark), so the cue is reached now. */
  onSilentReach?: (upTo: number) => void;

  constructor(maxChunkChars = MAX_SPEECH_CHUNK_CHARS) {
    if (!Number.isFinite(maxChunkChars) || maxChunkChars < 1) {
      throw new RangeError(`maxChunkChars must be at least 1 (got ${maxChunkChars}).`);
    }
    this.maxChunkChars = Math.floor(maxChunkChars);
  }

  /**
   * A screen change (a box, a scene, a slide turn) waits for the voice to reach `at` characters into the spoken text.
   * Chunks then end exactly there, so the change lands as the voice gets to it, not when a long chunk that ran on past
   * it ends (the owner's 2026-12-10 lesson: "when you're done talking about it, that's when it appears").
   */
  cueAt(at: number): void {
    if (!Number.isFinite(at) || at <= this.queued || this.cues.includes(at)) return;
    this.cues.push(at);
    this.cues.sort((a, b) => a - b);
    this.wake();
  }

  /**
   * The voice stops at `at` until the returned opener is called: the words before it are said, the rest wait. The voice
   * reached a part that is still being built, and must not talk about what is not on screen. A point already said
   * past holds nothing.
   */
  gateAt(at: number): () => void {
    if (!Number.isFinite(at) || at < this.queued) return () => {};
    this.gates.add(at);
    this.cueAt(at);
    return () => {
      if (this.gates.delete(at)) this.wake();
    };
  }

  /** Appends a streamed delta (small token deltas from Claude/Antigravity, or a whole message from Codex). */
  push(delta: string): void {
    if (!delta) return;
    this.raw += delta;
    this.set(this.raw, false);
  }

  /** Sets the whole reply accumulated so far. */
  update(visible: string): void {
    this.raw = visible;
    this.set(visible, false);
  }

  /** Marks the reply complete so any remaining text can be taken. */
  finish(finalReply?: string): void {
    if (finalReply !== undefined) this.raw = finalReply;
    this.finished = true;
    this.set(this.raw, true);
  }

  /** What is spoken as prose and what stays on screen (code blocks, display maths, tables). */
  get caption(): { spoken: string; shown: string } {
    return { spoken: this.spoken, shown: this.shown };
  }

  /** True once finished and no speech chunks remain. */
  get done(): boolean {
    return (
      this.finished &&
      this.pendingChunks.length === 0 &&
      (this.stuck || this.queued >= this.spoken.length)
    );
  }

  /** Returns the next ready speakable chunk (`<= maxChunkChars`), or `""` when waiting for more text. */
  take(): string {
    if (this.dropToSentenceEnd) {
      const rest = this.spoken.slice(this.queued);
      const end = /[.!?]["')\]]*\s+|\n+/.exec(rest);
      if (!end && !this.finished) return "";
      this.queued += end ? end.index + end[0].length : rest.length;
      this.lastTakenUpTo = this.queued;
      this.dropToSentenceEnd = false;
    }
    while (this.pendingChunks.length === 0) {
      if (this.stuck || this.gates.has(this.queued)) return "";
      const rest = this.spoken.slice(this.queued);
      if (!rest) return "";

      const cut = this.findCut(rest);
      if (cut <= 0) return "";

      const from = this.queued;
      this.queued += cut;
      const slice = rest.slice(0, cut).trim();
      const parts = slice ? splitReplyIntoSpeechChunks(slice, this.maxChunkChars) : [];
      if (!parts.length && this.cues.some((cue) => cue > from && cue <= this.queued)) this.onSilentReach?.(this.queued);
      const total = parts.reduce((sum, part) => sum + part.length, 0) || 1;
      let sum = 0;
      for (const part of parts) {
        sum += part.length;
        this.pendingChunks.push({ text: part, upTo: from + Math.round((cut * sum) / total) });
      }
    }
    const chunk = this.pendingChunks.shift();
    if (chunk) this.lastTakenUpTo = chunk.upTo;
    return chunk?.text ?? "";
  }

  /**
   * Drops everything written so far from speech: the learner talked over it (chunk 34). A sentence cut part-way is
   * dropped to its end, so the voice never starts mid-word; later sentences are spoken as usual. Each call bumps
   * `skips`, so a speaker part-way through a dropped chunk can tell and stop.
   */
  skip(): void {
    this.gates.clear();
    this.queued = this.spoken.length;
    this.pendingChunks = [];
    this.lastTakenUpTo = this.spoken.length;
    this.skipCount += 1;
    this.dropToSentenceEnd = Boolean(this.spoken.trim()) && lastSentenceEnd(this.spoken) < this.spoken.length;
  }

  /** How many times `skip` was called. */
  get skips(): number {
    return this.skipCount;
  }

  /** How far into `caption.spoken` (in characters) the chunks taken so far reach. */
  get takenUpTo(): number {
    return this.lastTakenUpTo;
  }

  /** Drains every speech chunk currently ready. */
  takeAll(): string[] {
    const chunks: string[] = [];
    for (let next = this.take(); next; next = this.take()) {
      chunks.push(next);
    }
    return chunks;
  }

  /** Resolves on the next update/finish, or when `signal` aborts. */
  next(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const done = () => {
        signal?.removeEventListener("abort", done);
        resolve();
      };
      this.waiting.push(done);
      signal?.addEventListener("abort", done, { once: true });
    });
  }

  private findCut(rest: string): number {
    this.cues = this.cues.filter((cue) => cue > this.queued);
    const cue = this.cues[0];
    // All the words before the next cue are here: speak exactly those, so the cue fires as the voice reaches it.
    if (cue !== undefined && rest.length >= cue - this.queued) return cue - this.queued;
    if (this.finished) return rest.length;
    if (this.queued === 0) {
      // Start on a natural first clause while the provider is still generating the sentence.
      // Not at a colon: a lone "…compilers:" chunk is said as a full stop (r8 eval: "This deck is about compilers." then "the programs…").
      const clause = /^[^,;:\n]{12,80}[,;]\s+/.exec(rest);
      if (clause && !/[\$`\\]/.test(clause[0])) return clause[0].length;
    }
    const sentenceEnd = lastSentenceEnd(rest);
    if (sentenceEnd > 0) return sentenceEnd;
    if (rest.length <= this.maxChunkChars) return 0;

    const space = rest.lastIndexOf(" ", this.maxChunkChars);
    return space > 0 ? space + 1 : this.maxChunkChars;
  }

  private set(reply: string, isFinal: boolean): void {
    const { spoken, shown } = extractScreenBlocks(reply, !isFinal);
    this.shown = shown;
    const taken = this.spoken.slice(0, this.queued);
    const trimmedFinal = isFinal && taken.trimEnd() === spoken;
    if (!this.stuck && !trimmedFinal && !spoken.startsWith(taken)) {
      this.stuck = true;
      console.warn("[SpeechFeed] the reply changed text already spoken; saying no more of it", {
        spokenChars: this.queued,
      });
    }
    if (!this.stuck) {
      this.spoken = spoken;
      if (trimmedFinal) this.queued = spoken.length;
    }
    this.wake();
  }

  private wake(): void {
    const waiting = this.waiting;
    this.waiting = [];
    for (const resolve of waiting) resolve();
  }
}
