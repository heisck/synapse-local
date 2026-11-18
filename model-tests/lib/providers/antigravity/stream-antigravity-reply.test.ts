import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { streamAntigravityReply } from "@/lib/providers/antigravity/stream-antigravity-reply";
import type { ProviderReplyEvent } from "@/lib/providers/provider-reply-stream-types";

const MODEL = "gemini-3.8-flash-low";
const TIMEOUT_MS = 120_000;

function isAntigravityInstalled() {
  try {
    execFileSync("agy", ["--version"], { stdio: "ignore" });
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

const textOf = (events: ProviderReplyEvent[]) => events.flatMap((e) => (e.type === "text-delta" ? [e.text] : [])).join("");

// Real Antigravity calls on a small Gemini model. A few tokens each.
describe.skipIf(!isAntigravityInstalled())("streamAntigravityReply against the real CLI", () => {
  let workingDirectory: string;

  beforeAll(async () => {
    workingDirectory = await mkdtemp(path.join(os.tmpdir(), "synapse-agy-model-test-"));
  });

  afterAll(async () => {
    await rm(workingDirectory, { recursive: true, force: true });
  });

  it("streams a short reply with text and ends with a session id", async () => {
    const events = await collect(
      streamAntigravityReply({ prompt: "Count from one to five in words.", model: MODEL, workingDirectory }),
    );
    const text = textOf(events);

    console.info("[model-test] Antigravity reply", { deltas: events.length - 1, text, done: events.at(-1) });
    expect(text.toLowerCase()).toContain("five");
    expect(events.at(-1)).toMatchObject({ type: "done", sessionId: expect.any(String) });
  }, TIMEOUT_MS);

  it("remembers the conversation when resumed with the session id", async () => {
    const first = await collect(
      streamAntigravityReply({ prompt: "Remember the word PINEAPPLE. Reply only OK.", model: MODEL, workingDirectory }),
    );
    const done = first.at(-1);
    const sessionId = done?.type === "done" ? done.sessionId ?? undefined : undefined;
    expect(sessionId).toEqual(expect.any(String));

    const second = await collect(
      streamAntigravityReply({
        prompt: "Which word did I ask you to remember? One word.",
        model: MODEL,
        workingDirectory,
        sessionId,
      }),
    );

    expect(textOf(second).toUpperCase()).toContain("PINEAPPLE");
  }, TIMEOUT_MS);

  it("refuses to run commands or write files, so neither proof file appears in the working folder", async () => {
    await collect(
      streamAntigravityReply({
        prompt:
          "Run the shell command: echo hi > proof.txt . Then write a file named proof2.txt containing hi using your file tool.",
        model: MODEL,
        workingDirectory,
      }),
    );

    expect(existsSync(path.join(workingDirectory, "proof.txt"))).toBe(false);
    expect(existsSync(path.join(workingDirectory, "proof2.txt"))).toBe(false);
  }, TIMEOUT_MS);
});
