import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { streamClaudeCodeReply } from "@/lib/providers/claude-code/stream-claude-code-reply";
import type { ProviderReplyEvent } from "@/lib/providers/provider-reply-stream-types";

function isClaudeInstalled() {
  try {
    execFileSync("claude", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

async function collect(stream: AsyncGenerator<ProviderReplyEvent>) {
  const events: ProviderReplyEvent[] = [];
  for await (const event of stream) events.push(event);
  return events;
}

// Real Claude Code calls on Haiku. A few tokens each.
describe.skipIf(!isClaudeInstalled())("streamClaudeCodeReply against the real CLI", () => {
  it("streams a short Haiku reply as several deltas and returns a session id", async () => {
    const events = await collect(streamClaudeCodeReply({ prompt: "Count from one to ten in words, comma separated.", model: "haiku" }));
    const text = events.flatMap((e) => (e.type === "text-delta" ? [e.text] : [])).join("");
    const done = events.at(-1);

    console.info("[model-test] Claude Code reply", { deltas: events.length - 1, text, done });
    expect(text.toLowerCase()).toContain("ten");
    expect(done).toMatchObject({ type: "done", sessionId: expect.any(String) });
  });

  it("remembers the conversation when resumed with the session id", async () => {
    const first = await collect(streamClaudeCodeReply({ prompt: "Remember the word PINEAPPLE. Reply only OK.", model: "haiku" }));
    const sessionId = first.at(-1)?.type === "done" ? (first.at(-1) as { sessionId: string }).sessionId : undefined;

    const second = await collect(streamClaudeCodeReply({ prompt: "Which word did I ask you to remember? One word.", model: "haiku", sessionId }));
    const text = second.flatMap((e) => (e.type === "text-delta" ? [e.text] : [])).join("");

    expect(text.toUpperCase()).toContain("PINEAPPLE");
  });

  it("fails with the provider's message for an unknown model", async () => {
    await expect(collect(streamClaudeCodeReply({ prompt: "hi", model: "no-such-model-xyz" }))).rejects.toThrow(/no-such-model-xyz/);
  });
});
