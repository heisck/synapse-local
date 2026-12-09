import type { ProviderReplyEvent } from "./provider-reply-stream-types";

const MARKER = "[Now";
/** A marker that has not closed by now is not our marker being repeated: the text goes out as it came. */
const MAX_HELD_CHARS = 1500;

/**
 * Each turn's message starts with our `[Now: …]` line (the document and the screen). A model sometimes starts its
 * reply with it too, and it was spoken aloud: 3 of 141 round 4 eval replies, all gpt-6-luna ("[Now: Active document:
 * “Eval test page”; canvas empty.] CSS padding adds…", and a bare "[Now:] The heart…"). It is our own marker, so it is
 * dropped from the start of the reply and logged. Text is held only while it could still be the marker's start, so a
 * reply that starts with anything else is not delayed. Other events pass at once, after any text held before them.
 */
export async function* dropEchoedNowMarker(events: AsyncIterable<ProviderReplyEvent>, context: Record<string, unknown>): AsyncGenerator<ProviderReplyEvent> {
  let held = "";
  let deciding = true;
  for await (const event of events) {
    if (!deciding) {
      yield event;
      continue;
    }
    if (event.type !== "text-delta") {
      // Text before a tool call has been decided on: it was not the marker, or the marker never closed.
      if (held.trim()) deciding = false;
      if (held) yield { type: "text-delta", text: held };
      held = "";
      yield event;
      continue;
    }
    held += event.text;
    const start = held.trimStart();
    if (!start) continue;
    if (MARKER.startsWith(start.slice(0, MARKER.length)) && start.length < MARKER.length) continue;
    if (!start.startsWith(MARKER)) {
      deciding = false;
      yield { type: "text-delta", text: held };
      held = "";
      continue;
    }
    const close = start.indexOf("]");
    if (close < 0) {
      if (start.length < MAX_HELD_CHARS) continue;
      deciding = false;
      yield { type: "text-delta", text: held };
      held = "";
      continue;
    }
    deciding = false;
    console.warn("[ProviderReply] the model repeated the [Now: …] context line; dropped it from the reply", { ...context, chars: close + 1 });
    const rest = start.slice(close + 1).trimStart();
    held = "";
    if (rest) yield { type: "text-delta", text: rest };
  }
  if (held) yield { type: "text-delta", text: held };
}
