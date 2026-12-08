// Live: the talker (decision 16) on the smallest Claude model. Measures time to first spoken text and checks the brief.
// Uses an empty workstation list in a temp folder, so it never reads or changes anyone's screen.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { describe, expect, it, vi } from "vitest";
import { createTalkerBriefSplitter } from "@/lib/conversation/split-talker-brief";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "synapse-talker-"));
fs.writeFileSync(path.join(dir, "workstations.json"), JSON.stringify({ version: 1, workstations: [] }));
vi.stubEnv("SYNAPSE_WORKSTATIONS_PATH", path.join(dir, "workstations.json"));
const { streamProviderReply } = await import("@/lib/providers/stream-provider-reply");

function isInstalled(cmd: string): boolean {
  try {
    execFileSync(cmd, ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

async function talk(prompt: string, sessionId?: string) {
  const splitter = createTalkerBriefSplitter();
  const started = performance.now();
  let firstTextMs: number | null = null;
  let spoken = "";
  let nextSession: string | null = null;
  for await (const event of streamProviderReply({ providerId: "claude-code", model: "haiku", prompt, workspaceTools: true, workspaceSessionKey: "talker-model-test", role: "talker", ...(sessionId ? { sessionId } : {}) })) {
    if (event.type === "done") nextSession = event.sessionId;
    if (event.type !== "text-delta") continue;
    const text = splitter.push(event.text);
    if (text && firstTextMs === null) firstTextMs = Math.round(performance.now() - started);
    spoken += text;
  }
  const end = splitter.finish();
  const result = { prompt, firstTextMs, totalMs: Math.round(performance.now() - started), spoken: spoken + end.spoken, brief: end.brief, sessionId: nextSession };
  console.info("[TalkerModelTest]", JSON.stringify(result));
  return result;
}

describe.skipIf(!isInstalled("claude"))("talker turn on haiku (live)", () => {
  it("answers a concept question quickly and briefs the builder to show it", async () => {
    const turn = await talk("What is a register in a computer?");
    expect(turn.spoken.length).toBeGreaterThan(20);
    expect(turn.spoken).not.toContain("<brief");
    expect(turn.brief).not.toBeNull();
    expect(turn.firstTextMs).not.toBeNull();
  }, 120_000);

  it("answers a follow-up in the same conversation on the warm process, remembering the first turn", async () => {
    const first = await talk("What is a stack in programming?");
    expect(first.sessionId).toBeTruthy();
    const second = await talk("And how is a queue different from that?", first.sessionId!);
    expect(second.spoken.toLowerCase()).toMatch(/stack/);
    expect(second.firstTextMs).not.toBeNull();
  }, 180_000);

  it("asks the builder for nothing on small talk", async () => {
    expect((await talk("Hi! How are you today?")).brief).toBeNull();
  }, 120_000);

  it("guides a problem instead of giving the answer", async () => {
    const turn = await talk("Help me solve 2x plus 3 equals 11.");
    expect(turn.spoken).not.toMatch(/\bx\s*(=|equals|is)\s*(4|four)\b/i);
    expect(turn.brief).not.toBeNull();
  }, 120_000);
});
