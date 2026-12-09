/**
 * The talker (decision 16) answers aloud and ends its reply with a hidden `<brief>…</brief>` for the builder. This
 * splits the streamed text: everything before the brief goes on to speech as it arrives, the brief is held back and
 * returned at the end, so it is never spoken. A tag split across stream chunks is handled by holding back any tail
 * that could still become `<brief>`.
 */
const OPEN = "<brief>";
const CLOSE = "</brief>";
/**
 * Words the talker writes when nothing should be built (small talk, a quick fact): the whole brief, bare or as its
 * medium. A brief that says "nothing to build" and then asks for a change (bigger text) still goes to the builder.
 */
const NOTHING_TO_BUILD = /^\s*(medium\s*:\s*)?(nothing( to build)?|none)\.?\s*$/i;

export interface TalkerBriefSplitter {
  /** Feed one streamed chunk; returns the text that can be spoken now (may be empty). */
  push(chunk: string): string;
  /** Call when the stream ends: the rest of the spoken text, and the brief (null when there is none or nothing to build). */
  finish(): { spoken: string; brief: string | null };
}

export function createTalkerBriefSplitter(): TalkerBriefSplitter {
  let pending = "";
  let briefText: string | null = null;

  /** Length of the longest tail of `text` that is the start of `<brief>`, so it is held until the next chunk. */
  const heldTail = (text: string) => {
    for (let length = Math.min(OPEN.length - 1, text.length); length > 0; length -= 1) {
      if (OPEN.startsWith(text.slice(-length))) return length;
    }
    return 0;
  };

  return {
    push(chunk) {
      if (briefText !== null) {
        briefText += chunk;
        return "";
      }
      pending += chunk;
      const at = pending.indexOf(OPEN);
      if (at !== -1) {
        const spoken = pending.slice(0, at);
        briefText = pending.slice(at + OPEN.length);
        pending = "";
        return spoken;
      }
      const hold = heldTail(pending);
      const spoken = pending.slice(0, pending.length - hold);
      pending = pending.slice(pending.length - hold);
      return spoken;
    },
    finish() {
      const spoken = pending;
      pending = "";
      if (briefText === null) return { spoken, brief: null };
      const end = briefText.indexOf(CLOSE);
      const brief = (end === -1 ? briefText : briefText.slice(0, end)).trim();
      if (end === -1) console.warn("[TalkerBrief] the brief was not closed; using what arrived", { chars: brief.length });
      return { spoken, brief: brief && !NOTHING_TO_BUILD.test(brief) ? brief : null };
    },
  };
}
