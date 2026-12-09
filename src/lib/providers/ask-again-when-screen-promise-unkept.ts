import type { ProviderReplyEvent } from "./provider-reply-stream-types";

type DoneEvent = Extract<ProviderReplyEvent, { type: "done" }>;

/**
 * Words that tell the learner something is about to be on screen: "I'll show…", "let's check…", "try this quick
 * check", "use the slider". Taken from the round 4 replies where gpt-6-luna said them and ended its turn with nothing
 * drawn. An answer that only talks ("Two plus two is four.") has none of them.
 */
const SCREEN_PROMISE =
  /\b(?:I['’]ll|I will|let me|let['’]s|we['’]ll)\s+(?:\w+\s+){0,2}?(?:show|draw|build|put|make|check|change|see|try|look|set up|open|quiz)\b|\btry (?:this|these|it|moving|changing|dragging|clicking)\b|\bquick (?:check|question|quiz)\b|\b(?:use|move|drag|try) the (?:slider|buttons?|switch|quiz)\b/i;

export function promisesSomethingOnScreen(reply: string): boolean {
  return SCREEN_PROMISE.test(reply);
}

/** The follow-up turn's message. It lifts the speak-first rule, which would otherwise ask for another sentence first. */
export const UNKEPT_SCREEN_PROMISE_PROMPT =
  "(Not spoken: your reply told the learner something would be on screen, but no tool ran, so the screen did not change. Make that tool call now. This turn is the exception to speaking first: call the tool at once, then say at most one short sentence, and never repeat what you already said.)";

/**
 * A board turn whose reply promises something on screen but whose tools changed nothing gets one follow-up turn in
 * the same conversation (decision 29). gpt-6-luna did this in 3 of 8 quiz runs even with the prompt's rule against it,
 * ending on a `final_answer` with no tool call; OpenAI's forum reports the same of Codex models. The learner hears one
 * reply: the follow-up's text continues it and a single done closes both. If the follow-up fails, the first reply
 * stands and the failure is logged.
 */
export async function* askAgainWhenScreenPromiseUnkept(
  runTurn: (followUp?: { sessionId: string; prompt: string }) => AsyncGenerator<ProviderReplyEvent>,
  countScreenChanges: () => number,
  context: Record<string, unknown>,
): AsyncGenerator<ProviderReplyEvent> {
  const before = countScreenChanges();
  let reply = "";
  let done: DoneEvent | null = null;
  for await (const event of runTurn()) {
    if (event.type === "done") done = event;
    else {
      if (event.type === "text-delta") reply += event.text;
      yield event;
    }
  }
  if (!done) return;
  if (countScreenChanges() !== before || !done.sessionId || !promisesSomethingOnScreen(reply)) {
    yield done;
    return;
  }
  console.warn("[ProviderReply] the reply promised something on screen but nothing changed; asking once more", { ...context, reply: reply.slice(0, 120) });
  let followUpDone: DoneEvent | null = null;
  let spoke = false;
  try {
    for await (const event of runTurn({ sessionId: done.sessionId, prompt: UNKEPT_SCREEN_PROMISE_PROMPT })) {
      if (event.type === "done") followUpDone = event;
      else if (event.type === "text-delta" && !spoke) {
        spoke = true;
        yield { type: "text-delta", text: /\s$/.test(reply) ? event.text : ` ${event.text.trimStart()}` };
      } else yield event;
    }
  } catch (error) {
    console.warn("[ProviderReply] follow-up turn failed; the first reply stands", { ...context, error: error instanceof Error ? error.message : String(error) });
  }
  console.info("[ProviderReply] follow-up turn finished", { ...context, screenChanged: countScreenChanges() !== before, durationMs: followUpDone?.durationMs ?? null });
  yield { type: "done", sessionId: followUpDone?.sessionId ?? done.sessionId, durationMs: done.durationMs + (followUpDone?.durationMs ?? 0) };
}
