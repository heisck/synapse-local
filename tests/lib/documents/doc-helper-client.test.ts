import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DocHelperCancelledError, DocHelperClient } from "@/lib/documents/doc-helper-client";

interface FakeWorker extends EventEmitter {
  stdin: PassThrough;
  stdout: PassThrough;
  stderr: PassThrough;
  killed: boolean;
  exitCode: number | null;
  kill: (signal?: NodeJS.Signals) => boolean;
  sent: Array<Record<string, unknown>>;
}

function createFakeSpawn(onCommand: (cmd: Record<string, unknown>, worker: FakeWorker) => void) {
  const workers: FakeWorker[] = [];
  const spawnImpl = vi.fn(() => {
    const child = new EventEmitter() as unknown as FakeWorker;
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.killed = false;
    child.exitCode = null;
    child.sent = [];
    child.kill = vi.fn(() => {
      child.killed = true;
      child.exitCode = 0;
      child.emit("exit", 0, null);
      return true;
    });

    let buf = "";
    child.stdin.on("data", (chunk: Buffer) => {
      buf += chunk.toString();
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const parsed = JSON.parse(line) as Record<string, unknown>;
        child.sent.push(parsed);
        onCommand(parsed, child);
      }
    });

    workers.push(child);
    return child as never;
  });

  return { spawnImpl, workers };
}

describe("DocHelperClient", () => {
  const clients: DocHelperClient[] = [];

  afterEach(async () => {
    while (clients.length) {
      await clients.pop()!.dispose();
    }
  });

  it("serializes page requests and parses analysis responses", async () => {
    const order: number[] = [];
    const { spawnImpl } = createFakeSpawn((cmd, w) => {
      if (cmd.cmd === "shutdown") {
        w.stdout.write(`${JSON.stringify({ id: cmd.id, ok: true })}\n`);
        w.exitCode = 0;
        w.emit("exit", 0, null);
        return;
      }
      if (cmd.cmd === "process_page") {
        const page = Number(cmd.page);
        order.push(page);
        setTimeout(() => {
          w.stdout.write(
            `${JSON.stringify({
              id: cmd.id,
              ok: true,
              page,
              format: "pdf",
              size: { width: 1280, height: 720 },
              mode: "digital-fast",
              lines: [],
              elements: [],
              rawText: `Page ${page}`,
              timingsMs: { totalMs: 5 },
              rssMb: 90,
              peakMb: 95,
              engineVersion: "synapse-local-ocr-v1",
            })}\n`,
          );
        }, 10);
      }
    });

    const client = new DocHelperClient({ spawnImpl, idleMs: 0 });
    clients.push(client);

    const [p1, p2] = await Promise.all([
      client.processPage("/tmp/deck.pdf", 1),
      client.processPage("/tmp/deck.pdf", 2),
    ]);

    expect(order).toEqual([1, 2]);
    expect(p1.rawText).toBe("Page 1");
    expect(p2.rawText).toBe("Page 2");
  });

  it("sends cancel immediately on AbortSignal and rejects with AbortError", async () => {
    const { spawnImpl, workers } = createFakeSpawn((cmd, w) => {
      if (cmd.cmd === "shutdown") {
        w.exitCode = 0;
        w.emit("exit", 0, null);
      }
    });

    const client = new DocHelperClient({ spawnImpl, idleMs: 0 });
    clients.push(client);

    const ac = new AbortController();
    const promise = client.processPage("/tmp/deck.pdf", 5, { signal: ac.signal });
    await new Promise((r) => setTimeout(r, 10));
    ac.abort();

    await expect(promise).rejects.toBeInstanceOf(DocHelperCancelledError);
    expect(workers[0].sent.some((c) => c.cmd === "cancel" && c.targetId === "1")).toBe(true);
  });

  it("recovers cleanly if the worker crashes mid-request and ignores malformed stdout", async () => {
    const { spawnImpl } = createFakeSpawn((cmd, w) => {
      if (cmd.cmd === "shutdown") {
        w.exitCode = 0;
        w.emit("exit", 0, null);
        return;
      }
      if (cmd.cmd === "inspect_doc" && cmd.filePath === "/tmp/crash.pdf") {
        w.stdout.write("not-json-garbage\n");
        w.stderr.write("fatal python traceback\n");
        w.exitCode = 1;
        w.emit("exit", 1, null);
        return;
      }
      if (cmd.cmd === "inspect_doc") {
        w.stdout.write(`${JSON.stringify({ id: cmd.id, ok: true, format: "pdf", pageCount: 12, fileSizeBytes: 100, mtimeMs: 1 })}\n`);
      }
    });

    const client = new DocHelperClient({ spawnImpl, idleMs: 0 });
    clients.push(client);

    await expect(client.inspectDoc("/tmp/crash.pdf")).rejects.toThrow(/exited unexpectedly.*fatal python traceback/);
    const meta = await client.inspectDoc("/tmp/good.pdf");
    expect(meta.pageCount).toBe(12);
    expect(spawnImpl).toHaveBeenCalledTimes(2);
  });

  it("rejects the waiting request and starts a new worker when writing to a dead worker fails", async () => {
    const { spawnImpl, workers } = createFakeSpawn((cmd, w) => {
      if (cmd.cmd === "inspect_doc" && cmd.filePath === "/tmp/good.pdf") {
        w.stdout.write(`${JSON.stringify({ id: cmd.id, ok: true, format: "pdf", pageCount: 4, fileSizeBytes: 10, mtimeMs: 1 })}\n`);
      }
    });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const client = new DocHelperClient({ spawnImpl, idleMs: 0 });
    clients.push(client);

    const waiting = client.inspectDoc("/tmp/first.pdf");
    await vi.waitFor(() => expect(workers[0]?.sent).toHaveLength(1));
    workers[0].stdin.emit("error", Object.assign(new Error("write EPIPE"), { code: "EPIPE" }));
    await expect(waiting).rejects.toThrow(/stopped taking requests: write EPIPE/);
    expect(error).toHaveBeenCalledWith("[DocHelperClient] could not write to the worker", { error: "write EPIPE" });

    expect((await client.inspectDoc("/tmp/good.pdf")).pageCount).toBe(4);
    expect(spawnImpl).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });
});
