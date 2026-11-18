import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ANTIGRAVITY_LOCKED_DOWN_SETTINGS } from "@/lib/providers/antigravity/stream-antigravity-reply";

function isInstalled(command: string): boolean {
  try {
    execFileSync(command, ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** Minimal valid 16 kHz mono 16-bit PCM WAV (0.25s tone) so file-format checks see real WAV headers. */
function makeSampleWav(): Buffer {
  const sampleRate = 16_000;
  const sampleCount = 4_000;
  const buf = Buffer.alloc(44 + sampleCount * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + sampleCount * 2, 4);
  buf.write("WAVE", 8);
  buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(sampleCount * 2, 40);
  for (let i = 0; i < sampleCount; i++) {
    buf.writeInt16LE(Math.round(8000 * Math.sin((2 * Math.PI * 440 * i) / sampleRate)), 44 + i * 2);
  }
  return buf;
}

function runCli(
  command: string,
  args: string[],
  stdinText: string,
  cwd: string,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.stdin.end(stdinText);
    child.once("close", (code) => resolve({ code, stdout, stderr }));
  });
}

describe("audio input support experiment across installed CLIs", () => {
  let workdir = "";
  let mediaDir = "";
  let wavPath = "";
  let wavBase64 = "";

  beforeAll(async () => {
    workdir = await mkdtemp(path.join(os.tmpdir(), "synapse-audio-exp-"));
    mediaDir = await mkdtemp(path.join(os.tmpdir(), "synapse-audio-file-"));
    wavPath = path.join(mediaDir, "sample.wav");
    const wav = makeSampleWav();
    await writeFile(wavPath, wav);
    wavBase64 = wav.toString("base64");
  });

  afterAll(async () => {
    if (workdir) await rm(workdir, { recursive: true, force: true });
    if (mediaDir) await rm(mediaDir, { recursive: true, force: true });
  });

  it.skipIf(!isInstalled("claude"))("checks whether Claude Code accepts audio input in stream-json", async () => {
    const help = execFileSync("claude", ["--help"], { encoding: "utf8" });
    expect(help).not.toMatch(/--audio\b/);

    const stdinLine = JSON.stringify({
      type: "user",
      message: {
        role: "user",
        content: [
          { type: "text", text: "Say OK if you can hear audio, otherwise explain." },
          { type: "input_audio", input_audio: { data: wavBase64, format: "wav" } },
        ],
      },
    });
    const res = await runCli(
      "claude",
      [
        "--print",
        "--input-format", "stream-json",
        "--output-format", "stream-json",
        "--verbose",
        "--model", "haiku",
        "--tools", "",
        "--strict-mcp-config",
        "--setting-sources", "",
      ],
      `${stdinLine}\n`,
      workdir,
    );

    const nonInit = res.stdout.split("\n").filter((l) => l && !l.includes('"subtype":"init"')).join("\n");
    console.info("[audio-exp:claude]", { code: res.code, nonInit: nonInit.slice(0, 600), stderr: res.stderr.slice(0, 400) });
    expect(res.code).not.toBe(0);
    expect(`${nonInit}\n${res.stderr}`).toMatch(/error|invalid|unsupported|input_audio/i);
  }, 60_000);

  it.skipIf(!isInstalled("agy"))("checks whether Antigravity accepts audio input in stream-json", async () => {
    const help = execFileSync("agy", ["--help"], { encoding: "utf8" });
    expect(help).not.toMatch(/--audio\b/);

    const stdinLine = JSON.stringify({
      event: "user",
      message: {
        role: "user",
        content: [
          { type: "text", text: "What sound is in this audio?" },
          { type: "input_audio", input_audio: { data: wavBase64, format: "wav" } },
        ],
      },
    });
    const res = await runCli(
      "agy",
      [
        "--print=",
        "--input-format", "stream-json",
        "--output-format", "stream-json",
        "--model", "gemini-3.8-flash-low",
        "--disable-slash-commands",
        "--settings", JSON.stringify(ANTIGRAVITY_LOCKED_DOWN_SETTINGS),
      ],
      `${stdinLine}\n`,
      workdir,
    );

    console.info("[audio-exp:agy]", { code: res.code, stderr: res.stderr.trim() });
    expect(res.code).not.toBe(0);
    expect(res.stderr).toContain('content block type "input_audio" is not supported (only "text")');
  }, 60_000);

  it.skipIf(!isInstalled("codex"))("checks whether Codex CLI accepts a WAV file via -i/--image", async () => {
    const help = execFileSync("codex", ["exec", "--help"], { encoding: "utf8" });
    expect(help).not.toMatch(/--audio\b/);

    const res = await runCli(
      "codex",
      [
        "exec",
        "--json",
        "--skip-git-repo-check",
        "--ignore-user-config",
        "--ignore-rules",
        "-c", 'sandbox_mode="read-only"',
        "--disable", "browser_use",
        "--disable", "in_app_browser",
        "--disable", "shell_tool",
        "--disable", "unified_exec",
        "--model", "gpt-6-luna",
        "-i", wavPath,
        "-",
      ],
      "What sound is in the attached file? Reply in one sentence.",
      workdir,
    );

    const messages = res.stdout
      .split("\n")
      .filter((line) => line.includes('"agent_message"'))
      .join("\n");
    console.info("[audio-exp:codex]", { code: res.code, messages, stderr: res.stderr.trim() });
    // Codex `-i` is image-only: with shell tools disabled it reports it cannot access/hear the audio.
    expect(res.code !== 0 || /can.?t|cannot|unable|not accessible|image|no audio/i.test(`${messages}\n${res.stderr}`)).toBe(true);
  }, 60_000);
});
