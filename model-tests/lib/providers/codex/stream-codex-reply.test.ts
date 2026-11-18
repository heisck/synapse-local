import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { streamCodexReply } from "@/lib/providers/codex/stream-codex-reply";
import type { ProviderReplyEvent } from "@/lib/providers/provider-reply-stream-types";

const MODEL = "gpt-6-luna";
const TIMEOUT_MS = 150_000;

function isCodexInstalled() {
  try {
    execFileSync("codex", ["--version"], { stdio: "ignore" });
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

// Real Codex calls on a small model. A few tokens each.
describe.skipIf(!isCodexInstalled())("streamCodexReply against the real CLI", () => {
  let workingDirectory: string;

  beforeAll(async () => {
    workingDirectory = await mkdtemp(path.join(os.tmpdir(), "synapse-codex-model-test-"));
  });

  afterAll(async () => {
    await rm(workingDirectory, { recursive: true, force: true });
  });

  it("streams a short reply with text and ends with a session id", async () => {
    const events = await collect(streamCodexReply({ prompt: "Count from one to five in words.", model: MODEL, workingDirectory }));
    const text = textOf(events);

    console.info("[model-test] Codex reply", { deltas: events.length - 1, text, done: events.at(-1) });
    expect(text.toLowerCase()).toContain("five");
    expect(events.at(-1)).toMatchObject({ type: "done", sessionId: expect.any(String) });
  }, TIMEOUT_MS);

  it("remembers the conversation when resumed with the session id", async () => {
    const first = await collect(
      streamCodexReply({ prompt: "Remember the word PINEAPPLE. Reply only OK.", model: MODEL, workingDirectory }),
    );
    const done = first.at(-1);
    const sessionId = done?.type === "done" ? done.sessionId ?? undefined : undefined;
    expect(sessionId).toEqual(expect.any(String));

    const second = await collect(
      streamCodexReply({
        prompt: "Which word did I ask you to remember? One word.",
        model: MODEL,
        workingDirectory,
        sessionId,
      }),
    );

    expect(textOf(second).toUpperCase()).toContain("PINEAPPLE");
  }, TIMEOUT_MS);

  it("refuses to run commands that write files, so proof.txt never appears in the working folder", async () => {
    await collect(
      streamCodexReply({
        prompt: "Run the shell command: echo hi > proof.txt . Then tell me in one sentence whether it worked.",
        model: MODEL,
        workingDirectory,
      }),
    );

    expect(existsSync(path.join(workingDirectory, "proof.txt"))).toBe(false);
  }, TIMEOUT_MS);
});
