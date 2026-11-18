import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ProviderReplyEvent } from "@/lib/providers/provider-reply-stream-types";

class StubCliProcess extends EventEmitter {
  stdin = new PassThrough();
  stdout = new PassThrough();
  stderr = new PassThrough();
  exitCode: number | null = null;
  signalCode: NodeJS.Signals | null = null;
  ignoreSigterm = false;
  kill = vi.fn((signal: NodeJS.Signals = "SIGTERM") => {
    if (this.exitCode !== null || this.signalCode !== null) return false;
    if (signal === "SIGTERM" && this.ignoreSigterm) return true;
    this.signalCode = signal;
    this.stdout.end();
    this.stderr.end();
    setImmediate(() => this.emit("close", null, signal));
    return true;
  });
}

let stubProcess: StubCliProcess;
const spawnMock = vi.fn(() => stubProcess);
vi.mock("node:child_process", () => ({ spawn: spawnMock }));

const { runStreamingProviderCli } = await import("@/lib/providers/run-streaming-provider-cli");
const { ProviderReplyError } = await import("@/lib/providers/provider-reply-stream-types");

beforeEach(() => {
  stubProcess = new StubCliProcess();
  spawnMock.mockClear();
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("runStreamingProviderCli resilience", () => {
  it("escalates to SIGKILL when a cancelled CLI ignores SIGTERM", async () => {
    stubProcess.ignoreSigterm = true;
    const controller = new AbortController();

    const stream = runStreamingProviderCli({
      providerName: "Test",
      logPrefix: "TestReply",
      command: "test-cli",
      args: [],
      stdinText: "hi",
      signal: controller.signal,
      killGraceMs: 25,
      parseLine: (line) => JSON.parse(line),
    });

    const pending = stream.next();
    controller.abort();

    await expect(pending).rejects.toThrow("Reply cancelled");
    expect(stubProcess.kill).toHaveBeenCalledWith("SIGTERM");
    expect(stubProcess.kill).toHaveBeenCalledWith("SIGKILL");
  });

  it("terminates a stalled CLI after inactivityTimeoutMs and throws ProviderReplyError", async () => {
    stubProcess.ignoreSigterm = true;

    const stream = runStreamingProviderCli({
      providerName: "TestProvider",
      logPrefix: "TestReply",
      command: "test-cli",
      args: [],
      stdinText: "hi",
      inactivityTimeoutMs: 30,
      killGraceMs: 20,
      parseLine: (line) => JSON.parse(line),
    });

    await expect(stream.next()).rejects.toThrow(ProviderReplyError);
    expect(stubProcess.kill).toHaveBeenCalledWith("SIGTERM");
    expect(stubProcess.kill).toHaveBeenCalledWith("SIGKILL");
  });

  it("resets the inactivity timer when output arrives and completes normally", async () => {
    const stream = runStreamingProviderCli({
      providerName: "TestProvider",
      logPrefix: "TestReply",
      command: "test-cli",
      args: [],
      stdinText: "hi",
      inactivityTimeoutMs: 60,
      parseLine: (line) => (line.trim() ? JSON.parse(line) : null),
    });

    setTimeout(() => stubProcess.stdout.write('{"kind":"text-delta","text":"one"}\n'), 25);
    setTimeout(() => stubProcess.stdout.write('{"kind":"text-delta","text":"two"}\n'), 55);
    setTimeout(() => {
      stubProcess.stdout.write('{"kind":"finished","sessionId":null,"isError":false,"resultText":"","durationMs":1}\n');
      stubProcess.stdout.end();
      stubProcess.stderr.end();
      stubProcess.exitCode = 0;
      stubProcess.emit("close", 0, null);
    }, 85);

    const events: ProviderReplyEvent[] = [];
    for await (const event of stream) events.push(event);

    expect(events.map((event) => event.type)).toEqual(["text-delta", "text-delta", "done"]);
    expect(stubProcess.kill).not.toHaveBeenCalled();
  });
});
