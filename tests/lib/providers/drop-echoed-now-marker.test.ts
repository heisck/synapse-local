import { describe, expect, it, vi } from "vitest";
import { dropEchoedNowMarker } from "@/lib/providers/drop-echoed-now-marker";
import type { ProviderReplyEvent } from "@/lib/providers/provider-reply-stream-types";

const done: ProviderReplyEvent = { type: "done", sessionId: null, durationMs: 1 };
const text = (...parts: string[]): ProviderReplyEvent[] => parts.map((part) => ({ type: "text-delta", text: part }));
async function run(events: ProviderReplyEvent[]) {
  const out: ProviderReplyEvent[] = [];
  for await (const event of dropEchoedNowMarker((async function* () { yield* events; })(), { model: "m" })) out.push(event);
  return { out, said: out.filter((e) => e.type === "text-delta").map((e) => (e as { text: string }).text).join("") };
}

describe("dropEchoedNowMarker", () => {
  it("drops our [Now: …] line when the model starts its reply with it, even split across pieces, and logs it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { said, out } = await run([...text(" [No", "w: Active document: “Eval test page”; canvas", " empty.] CSS padding", " adds space."), done]);
    expect(said).toBe("CSS padding adds space.");
    expect(out.at(-1)).toEqual(done);
    expect(warn).toHaveBeenCalledWith("[ProviderReply] the model repeated the [Now: …] context line; dropped it from the reply", { model: "m", chars: 55 });
    warn.mockRestore();
  });

  it("drops a bare [Now:] too", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect((await run([...text("[Now:] The heart is like a house."), done])).said).toBe("The heart is like a house.");
  });

  it("passes any other reply through at once, untouched, including a later [Now: …] or other brackets", async () => {
    const events = [...text("[Note] Four. ", "[Now: x] stays"), done];
    expect((await run(events)).out).toEqual(events);
    expect((await run([...text("N"), done])).said).toBe("N");
  });

  it("keeps the order of text and tool events, and judges the text after a tool call that came first", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const tool: ProviderReplyEvent = { type: "tool-finished" };
    expect((await run([tool, ...text("[Now: a] Hi"), done])).out).toEqual([tool, ...text("Hi"), done]);
    // "[No" was all the text before the call: it went out as it was, and text after it is not judged again.
    expect((await run([...text("[No"), tool, ...text("w: a] Hi"), done])).out).toEqual([...text("[No"), tool, ...text("w: a] Hi"), done]);
  });

  it("lets an unclosed bracket through once it is too long to be our marker, and anything held when the stream ends", async () => {
    const long = `[Now ${"x".repeat(1600)}`;
    expect((await run([...text(long, " more"), done])).said).toBe(`${long} more`);
    expect((await run(text("[Now: never closed"))).said).toBe("[Now: never closed");
  });
});
