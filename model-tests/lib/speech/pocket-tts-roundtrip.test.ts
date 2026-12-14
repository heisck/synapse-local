import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  HELPER_STT_SAMPLE_RATE,
  helperSpeechStream,
  helperTranscribe,
  probeVoiceHelper,
  type SpeechStream,
} from "@/lib/speech/pocket-tts-client";
import { splitReplyIntoSpeechChunks } from "@/lib/speech/split-reply-into-speech-chunks";

/** Collects a whole speech stream into one buffer, to hand it to the recogniser. */
async function collectSpeech(stream: SpeechStream): Promise<{ samples: Float32Array; sampleRate: number }> {
  const parts: Float32Array[] = [];
  for await (const chunk of stream.chunks) parts.push(chunk);
  const samples = new Float32Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    samples.set(part, offset);
    offset += part.length;
  }
  return { samples, sampleRate: stream.sampleRate };
}

function hasUv(): boolean {
  try {
    execFileSync("uv", ["--version"], { stdio: "ignore" });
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
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

function resampleLinear(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
  const out = new Float32Array(Math.floor((samples.length * toRate) / fromRate));
  const step = fromRate / toRate;
  for (let i = 0; i < out.length; i++) {
    const at = i * step;
    const lo = Math.floor(at);
    const hi = Math.min(samples.length - 1, lo + 1);
    out[i] = samples[lo] + (samples[hi] - samples[lo]) * (at - lo);
  }
  return out;
}

const ORIGIN = "http://localhost:3000";
const withOrigin = (origin: string): typeof fetch => (input, init) =>
  fetch(input, { ...init, headers: { ...(init?.headers as Record<string, string>), Origin: origin } });

describe.skipIf(!hasUv())("Pocket TTS helper live round trip", () => {
  let child: ChildProcess | null = null;
  let baseUrl = "";

  beforeAll(async () => {
    const port = await findFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    const scriptPath = path.resolve(process.cwd(), "voice-helper/voice-helper.py");
    child = spawn("uv", ["run", scriptPath, "--origin", ORIGIN, "--port", String(port)], {
      stdio: ["ignore", "pipe", "pipe"],
    });

    const deadline = Date.now() + 90_000;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(`voice-helper exited early with code ${child.exitCode}`);
      }
      const probe = await probeVoiceHelper(withOrigin(ORIGIN), baseUrl);
      if (probe.status === "ready") {
        expect(probe.stt).toBe(true);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    throw new Error("Timed out waiting for voice-helper /health");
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

  it.each(["original", "gentle", "slow"] as const)("round trips Pocket TTS at %s pace through the local recognizer", async (pace) => {
    const chunks = splitReplyIntoSpeechChunks(
      "Osmosis moves water across a membrane.\n```py\nprint('skip')\n```\nCheck **slide 21**!",
    );
    expect(chunks).toEqual(["Osmosis moves water across a membrane. Check slide 21!"]);

    const startedAt = Date.now();
    const stream = await helperSpeechStream(chunks[0], {
      pace,
      fetchImpl: withOrigin(ORIGIN),
      baseUrl,
      origin: ORIGIN,
    });
    const { samples, sampleRate } = await collectSpeech(stream);
    const ttsDurationMs = Date.now() - startedAt;

    expect(sampleRate).toBe(24_000);
    expect(samples.length).toBeGreaterThan(sampleRate);
    let peak = 0;
    for (const s of samples) {
      if (Math.abs(s) > peak) peak = Math.abs(s);
    }
    expect(peak).toBeGreaterThan(0.05);

    const heard = await helperTranscribe(resampleLinear(samples, sampleRate, HELPER_STT_SAMPLE_RATE), {
      fetchImpl: withOrigin(ORIGIN),
      baseUrl,
      origin: ORIGIN,
    });
    console.info("[model-test] Pocket TTS round trip", { pace, ttsDurationMs, audioSeconds: +(samples.length / sampleRate).toFixed(2), heard });

    const lower = heard.toLowerCase();
    expect(lower).toContain("osmosis");
    expect(lower).toContain("membrane");
    expect(lower).toMatch(/21|twenty[- ]one/);
  }, 60_000);

  it("refuses requests from an unapproved browser origin", async () => {
    await expect(
      helperSpeechStream("Hello.", {
        fetchImpl: withOrigin("https://evil.example"),
        baseUrl,
      }),
    ).rejects.toMatchObject({ code: "HELPER_REFUSED" });
  });
});
