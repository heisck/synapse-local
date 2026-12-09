import { afterEach, describe, expect, it, vi } from "vitest";
import { askAgainWhenScreenPromiseUnkept, promisesSomethingOnScreen, UNKEPT_SCREEN_PROMISE_PROMPT } from "@/lib/providers/ask-again-when-screen-promise-unkept";
import type { ProviderReplyEvent } from "@/lib/providers/provider-reply-stream-types";

const done = (sessionId: string | null, durationMs: number): ProviderReplyEvent => ({ type: "done", sessionId, durationMs });
const text = (t: string): ProviderReplyEvent => ({ type: "text-delta", text: t });

/** A fake provider: each turn plays its events, and a turn may change the screen. */
function fakeTurns(turns: { events: ProviderReplyEvent[]; changesScreen?: boolean; fails?: boolean }[]) {
  let changes = 0;
  const calls: ({ sessionId: string; prompt: string } | undefined)[] = [];
  const runTurn = async function* (followUp?: { sessionId: string; prompt: string }) {
    const turn = turns[calls.length];
    calls.push(followUp);
    if (turn.fails) throw new Error("Codex stopped");
    for (const event of turn.events) {
      if (event.type === "done" && turn.changesScreen) changes += 1;
      yield event;
    }
  };
  return { runTurn, count: () => changes, calls };
}

async function collect(gen: AsyncGenerator<ProviderReplyEvent>) {
  const out: ProviderReplyEvent[] = [];
  for await (const event of gen) out.push(event);
  return out;
}

afterEach(() => vi.restoreAllMocks());

describe("promisesSomethingOnScreen", () => {
  it.each([
    "Sure, try this quick check about stacks.",
    "Let’s check with a quick stack question.",
    "I’ll check your stack knowledge with a quick quiz.",
    "I’ll show how padding adds space inside each cell, and let you adjust it live.",
    "Padding adds space inside each cell; let's change it live.",
    "Try moving the slider to see the spacing change.",
  ])("hears a promise of something on screen in %j", (reply) => {
    expect(promisesSomethingOnScreen(reply)).toBe(true);
  });

  it.each(["Two plus two is four.", "A stack is like a pile of plates: the last one on is the first one off.", ""])("hears none in a reply that only talks: %j", (reply) => {
    expect(promisesSomethingOnScreen(reply)).toBe(false);
  });
});

describe("askAgainWhenScreenPromiseUnkept", () => {
  it("asks once more in the same conversation when the reply promised a quiz and nothing changed, and joins both into one reply", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    const fake = fakeTurns([
      { events: [text("Sure, try this quick check about stacks."), done("t-1", 900)] },
      { events: [text("Here it is."), done("t-1", 700)], changesScreen: true },
    ]);
    const out = await collect(askAgainWhenScreenPromiseUnkept(fake.runTurn, fake.count, { model: "m" }));
    expect(fake.calls).toEqual([undefined, { sessionId: "t-1", prompt: UNKEPT_SCREEN_PROMISE_PROMPT }]);
    expect(out).toEqual([text("Sure, try this quick check about stacks."), text(" Here it is."), done("t-1", 1600)]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("promised something on screen"), expect.objectContaining({ model: "m" }));
  });

  it("does not ask again when the turn changed the screen, when the reply promised nothing, or when there is no conversation to continue", async () => {
    for (const turn of [
      { events: [text("I'll show you a stack."), done("t-1", 5)], changesScreen: true },
      { events: [text("Two plus two is four."), done("t-1", 5)] },
      { events: [text("I'll show you a stack."), done(null, 5)] },
    ]) {
      const fake = fakeTurns([turn]);
      const out = await collect(askAgainWhenScreenPromiseUnkept(fake.runTurn, fake.count, {}));
      expect(fake.calls).toHaveLength(1);
      expect(out.at(-1)).toEqual(turn.events.at(-1));
    }
  });

  it("asks only once, even if the follow-up also changes nothing", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const fake = fakeTurns([
      { events: [text("Let's check what you know. "), done("t-1", 5)] },
      { events: [text("Let's check again."), done("t-1", 5)] },
    ]);
    const out = await collect(askAgainWhenScreenPromiseUnkept(fake.runTurn, fake.count, {}));
    expect(fake.calls).toHaveLength(2);
    expect(out.filter((e) => e.type === "done")).toEqual([done("t-1", 10)]);
    expect(out[1]).toEqual(text("Let's check again."));
    expect(info).toHaveBeenCalledWith("[ProviderReply] follow-up turn finished", { screenChanged: false, durationMs: 5 });
  });

  it("keeps the first reply and logs the cause when the follow-up fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    const fake = fakeTurns([{ events: [text("I'll show you."), done("t-1", 5)] }, { events: [], fails: true }]);
    const out = await collect(askAgainWhenScreenPromiseUnkept(fake.runTurn, fake.count, {}));
    expect(out).toEqual([text("I'll show you."), done("t-1", 5)]);
    expect(warn).toHaveBeenCalledWith("[ProviderReply] follow-up turn failed; the first reply stands", { error: "Codex stopped" });
  });

  it("passes a first turn's failure straight through, without a done", async () => {
    const fake = fakeTurns([{ events: [], fails: true }]);
    await expect(collect(askAgainWhenScreenPromiseUnkept(fake.runTurn, fake.count, {}))).rejects.toThrow("Codex stopped");
  });
});
