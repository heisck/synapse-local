/**
 * Phase 8 chunk 1: why each silence in a lesson happened, read from what the page did around it. Every eval so far
 * was labelled by hand from the voice log (p2l to p5l); the summary now carries the cause, so a run says at once which
 * layer to fix.
 *
 * A silence is `{ from, to }` in page ms (performance.now). Events are what the page did, in the same clock:
 * - `{ at, kind: "turn", role }`: a reply request went out (`role` "voice" or "builder");
 * - `{ at, kind: "caughtUp" }`: keep_teaching was told the voice caught up, so the model writes on;
 * - `{ at, kind: "log", text }`: a "[Parts]" or keep_teaching line from the page;
 * - `{ at, kind: "speech", aheadS, dryS, waitedS }`: a speech chunk was fully queued; `aheadS` is how much audio was
 *   then left to play, `dryS` how long the voice ran dry inside it (synthesis slower than playback).
 *
 * Causes, first match wins:
 * - "next turn": a voice reply request went out during the silence. `beforeRequestMs` is the wait before it (pause,
 *   or the turn end waiting for the builder: `afterBuilder`); `firstWordsMs` is the model's time to its first audio.
 * - "talk on late": keep_teaching or show_part let the model write on shortly before the speech ran out, so its next
 *   words came after it. `answeredBeforeEndMs` is how early it was told; `queuedAheadS` is the audio left when the
 *   last chunk before it was queued (under the 4 s lead means synthesis finished too late to answer early), and
 *   `voiceDryS` the time the voice ran dry in the chunks before it.
 * - "waiting for part": the builder's board landed during the silence, so the voice was held for a part.
 * - "quiet mid-reply": none of these; the model stopped speaking inside one reply.
 */

/** How long before a silence a "write on" answer still explains it: the lead is 4 s, plus the model's writing time. */
const TALK_ON_WINDOW_MS = 8000;
/** A turn request this soon after the builder finished was waiting for it. */
const BUILDER_WAIT_MS = 400;

export function labelSilenceCause(silence, events) {
  const { from, to } = silence;
  const within = (at, start, end) => at >= start && at <= end;
  const turn = events.find((e) => e.kind === "turn" && e.role !== "builder" && within(e.at, from - 500, to));
  if (turn) {
    const builderDone = events.filter((e) => e.kind === "log" && /builder done/.test(e.text) && within(e.at, from - 500, turn.at)).at(-1);
    return {
      cause: "next turn",
      beforeRequestMs: Math.round(Math.max(0, turn.at - from)),
      firstWordsMs: Math.round(to - turn.at),
      ...(builderDone && turn.at - builderDone.at <= BUILDER_WAIT_MS ? { afterBuilder: true } : {}),
    };
  }
  const talkOn = events.filter((e) => (e.kind === "caughtUp" || (e.kind === "log" && /told it to talk on/.test(e.text))) && within(e.at, from - TALK_ON_WINDOW_MS, to)).at(-1);
  if (talkOn) {
    const speech = events.filter((e) => e.kind === "speech" && within(e.at, talkOn.at - TALK_ON_WINDOW_MS * 2, talkOn.at + 50));
    const last = speech.at(-1);
    const dry = speech.reduce((sum, e) => sum + (e.dryS ?? 0), 0);
    return {
      cause: "talk on late",
      answeredBeforeEndMs: Math.round(from - talkOn.at),
      ...(last ? { queuedAheadS: last.aheadS, voiceDryS: Number(dry.toFixed(2)) } : {}),
    };
  }
  if (events.some((e) => e.kind === "log" && /builder board applied|drew in/.test(e.text) && within(e.at, from, to))) return { cause: "waiting for part" };
  return { cause: "quiet mid-reply" };
}

/** Each silence with its cause; `from` and `to` are dropped, as `afterS` already places it. */
export function labelSilences(silences, events) {
  return silences.map(({ from, to, ...rest }) => ({ ...rest, ...labelSilenceCause({ from, to }, events) }));
}
