import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { streamProviderReply } from "@/lib/providers/stream-provider-reply";
import { helperSpeechStream, probeVoiceHelper } from "@/lib/speech/pocket-tts-client";
import { SpeechFeed } from "@/lib/speech/split-reply-into-speech-chunks";

function isInstalled(cmd: string): boolean {
  try {
    execFileSync(cmd, ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      server.close(() => resolve(port));
    });
  });
}

const ORIGIN = "http://localhost:3000";
const withOrigin: typeof fetch = (input, init) =>
  fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string>), Origin: ORIGIN } });

describe.skipIf(!isInstalled("uv"))("phase 1.9 live latency benchmark (first text + first audio)", () => {
  let child: ChildProcess | null = null;
  let baseUrl = "";

  beforeAll(async () => {
    const port = await findFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    const scriptPath = path.resolve(process.cwd(), "voice-helper/voice-helper.py");
    child = spawn("uv", ["run", scriptPath, "--origin", ORIGIN, "--port", String(port), "--stt-model", "none"], {
      stdio: ["ignore", "pipe", "pipe"],
    });
    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) throw new Error(`voice-helper exited with code ${child.exitCode}`);
      const probe = await probeVoiceHelper(withOrigin, baseUrl);
      if (probe.status === "ready") return;
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
    throw new Error("Timed out waiting for voice-helper");
  }, 95_000);

  afterAll(async () => {
    if (!child || child.exitCode !== null) return;
    child.kill("SIGTERM");
    await new Promise<void>((resolve) => {
      const killer = setTimeout(() => {
        if (child && child.exitCode === null) child.kill("SIGKILL");
        resolve();
      }, 2_000);
      child!.once("close", () => {
        clearTimeout(killer);
        resolve();
      });
    });
  });

  async function benchmarkProvider(providerId: string, model: string) {
    const startedAt = Date.now();
    let firstTextMs: number | null = null;
    let firstAudioMs: number | null = null;
    const feed = new SpeechFeed();
    let fullText = "";

    const speechTask = (async () => {
      for (;;) {
        const chunk = feed.take();
        if (!chunk) {
          if (feed.done) break;
          await feed.next();
          continue;
        }
        const stream = await helperSpeechStream(chunk, { fetchImpl: withOrigin, baseUrl, origin: ORIGIN });
        for await (const pcm of stream.chunks) {
          if (pcm.length > 0 && firstAudioMs === null) {
            firstAudioMs = Date.now() - startedAt;
          }
        }
      }
    })();

    for await (const event of streamProviderReply({
      providerId,
      model,
      prompt: "Explain osmosis in one short sentence.",
    })) {
      if (event.type === "text-delta") {
        if (firstTextMs === null) firstTextMs = Date.now() - startedAt;
        fullText += event.text;
        feed.push(event.text);
      }
    }
    feed.finish();
    await speechTask;
    const totalMs = Date.now() - startedAt;

    console.info("[benchmark]", { providerId, model, firstTextMs, firstAudioMs, totalMs, replyChars: fullText.length });
    expect(fullText.trim().length).toBeGreaterThan(0);
    expect(firstTextMs).toEqual(expect.any(Number));
    expect(firstAudioMs).toEqual(expect.any(Number));
  }

  it.skipIf(!isInstalled("claude"))("benchmarks Claude Code (haiku) -> Pocket TTS", async () => {
    await benchmarkProvider("claude-code", "haiku");
  }, 90_000);

  it.skipIf(!isInstalled("agy"))("benchmarks Antigravity (gemini-3.8-flash-low) -> Pocket TTS", async () => {
    await benchmarkProvider("antigravity", "gemini-3.8-flash-low");
  }, 90_000);

  it.skipIf(!isInstalled("codex"))("benchmarks Codex (gpt-6-luna) -> Pocket TTS", async () => {
    await benchmarkProvider("codex", "gpt-6-luna");
  }, 90_000);
});
