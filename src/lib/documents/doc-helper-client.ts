import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";
import type { DocMetadata, PageAnalysis, RenderedPage } from "./document-types";

const DEFAULT_IDLE_MS = 5 * 60_000;
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;
const STDERR_KEEP_CHARS = 2_000;

export class DocHelperCancelledError extends Error {
  constructor(message = "Document processing cancelled.") {
    super(message);
    this.name = "AbortError";
  }
}

interface DocHelperClientOptions {
  command?: string;
  args?: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  idleMs?: number;
  requestTimeoutMs?: number;
  spawnImpl?: typeof spawn;
}

interface PendingRequest {
  id: string;
  resolve: (value: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  onAbort?: () => void;
  signal?: AbortSignal;
}

/**
 * Manages one lightweight Python `doc_helper.py` stdio worker on demand.
 * Serializes heavy commands page-by-page, supports instant AbortSignal cancellation,
 * and shuts the worker down after idle timeout to reclaim RAM.
 */
export class DocHelperClient {
  private readonly command: string;
  private readonly args: string[];
  private readonly cwd: string;
  private readonly env: NodeJS.ProcessEnv | undefined;
  private readonly idleMs: number;
  private readonly requestTimeoutMs: number;
  private readonly spawnImpl: typeof spawn;

  private child: ChildProcessWithoutNullStreams | null = null;
  private pending = new Map<string, PendingRequest>();
  private queue: Promise<void> = Promise.resolve();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private nextId = 1;
  private stderrTail = "";

  constructor(options: DocHelperClientOptions = {}) {
    const repoRoot = process.cwd();
    const scriptPath = path.join(repoRoot, "doc-helper", "doc_helper.py");
    this.command = options.command ?? "uv";
    this.args = options.args ?? [
      "run",
      "--python", "3.12",
      "--with", "onnxruntime>=1.20",
      "--with", "pypdfium2>=4.30",
      "--with", "numpy>=2",
      "--with", "pillow>=10",
      "--with", "scipy>=1.13",
      scriptPath,
    ];
    this.cwd = options.cwd ?? repoRoot;
    this.env = options.env;
    this.idleMs = options.idleMs ?? DEFAULT_IDLE_MS;
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.spawnImpl = options.spawnImpl ?? spawn;
  }

  private resetIdleTimer(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    if (this.idleMs <= 0) return;
    this.idleTimer = setTimeout(() => {
      if (this.pending.size === 0) {
        console.info("[DocHelperClient] shutting down idle worker to release RAM");
        void this.dispose();
      }
    }, this.idleMs);
    this.idleTimer.unref?.();
  }

  private ensureWorker(): ChildProcessWithoutNullStreams {
    if (this.child && !this.child.killed && this.child.exitCode === null) {
      this.resetIdleTimer();
      return this.child;
    }

    this.stderrTail = "";
    const child = this.spawnImpl(this.command, this.args, {
      cwd: this.cwd,
      env: this.env ? { ...process.env, ...this.env } : process.env,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child = child;
    this.resetIdleTimer();

    child.stderr.on("data", (chunk: Buffer | string) => {
      this.stderrTail = (this.stderrTail + chunk.toString()).slice(-STDERR_KEEP_CHARS);
    });

    const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on("line", (line) => {
      if (!line.trim()) return;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(line) as Record<string, unknown>;
      } catch (err) {
        console.warn("[DocHelperClient] ignoring malformed worker line", {
          error: err instanceof Error ? err.message : String(err),
        });
        return;
      }
      const id = typeof parsed.id === "string" ? parsed.id : "";
      const entry = this.pending.get(id);
      if (!entry) return;
      this.cleanupPending(id);
      if (parsed.cancelled) {
        entry.reject(new DocHelperCancelledError());
        return;
      }
      if (parsed.ok === false) {
        const msg = typeof parsed.error === "string" ? parsed.error : "Document helper failed.";
        entry.reject(new Error(msg));
        return;
      }
      entry.resolve(parsed);
    });

    const failAll = (reason: string) => {
      rl.close();
      if (this.child === child) this.child = null;
      for (const [id, entry] of this.pending.entries()) {
        this.cleanupPending(id);
        entry.reject(new Error(reason));
      }
    };

    child.on("error", (err) => {
      console.error("[DocHelperClient] worker process error", { error: err.message });
      failAll(`Document helper process failed: ${err.message}`);
    });

    // A write to a worker that has just died raises EPIPE on stdin; without a listener that would crash the server.
    child.stdin.on("error", (err) => {
      console.error("[DocHelperClient] could not write to the worker", { error: err.message });
      failAll(`Document helper stopped taking requests: ${err.message}`);
      child.kill();
    });

    child.on("exit", (code, signal) => {
      if (this.pending.size > 0) {
        const detail = this.stderrTail.trim().split("\n").pop() ?? "";
        failAll(`Document helper exited unexpectedly (${signal ?? code ?? "unknown"})${detail ? `: ${detail}` : ""}`);
      } else if (this.child === child) {
        this.child = null;
      }
    });

    return child;
  }

  private cleanupPending(id: string): void {
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    clearTimeout(entry.timer);
    if (entry.signal && entry.onAbort) {
      entry.signal.removeEventListener("abort", entry.onAbort);
    }
    this.resetIdleTimer();
  }

  private sendRaw(payload: Record<string, unknown>): void {
    const child = this.ensureWorker();
    child.stdin.write(`${JSON.stringify(payload)}\n`);
  }

  private request(payload: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> {
    if (signal?.aborted) return Promise.reject(new DocHelperCancelledError());

    const id = String(this.nextId++);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.cleanupPending(id);
        try {
          this.sendRaw({ id: `cancel-${id}`, cmd: "cancel", targetId: id });
        } catch {
          // ignore if worker already closed
        }
        reject(new Error(`Document helper timed out after ${this.requestTimeoutMs}ms`));
      }, this.requestTimeoutMs);

      const onAbort = () => {
        if (!this.pending.has(id)) return;
        this.cleanupPending(id);
        try {
          this.sendRaw({ id: `cancel-${id}`, cmd: "cancel", targetId: id });
        } catch {
          // ignore if worker already closed
        }
        reject(new DocHelperCancelledError());
      };

      this.pending.set(id, { id, resolve, reject, timer, onAbort, signal });
      signal?.addEventListener("abort", onAbort, { once: true });

      try {
        this.sendRaw({ id, ...payload });
      } catch (err) {
        this.cleanupPending(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  private runSerialized<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.queue.then(fn, fn);
    this.queue = next.then(() => undefined, () => undefined);
    return next;
  }

  async inspectDoc(filePath: string, signal?: AbortSignal): Promise<DocMetadata> {
    const res = await this.runSerialized(() => this.request({ cmd: "inspect_doc", filePath }, signal));
    return res as unknown as DocMetadata;
  }

  async processPage(
    filePath: string,
    page: number,
    options: { neuralLabel?: boolean; skipLabeller?: boolean; signal?: AbortSignal } = {},
  ): Promise<PageAnalysis> {
    const { neuralLabel = false, skipLabeller = false, signal } = options;
    const res = await this.runSerialized(() =>
      this.request(
        { cmd: "process_page", filePath, page, neuralLabel, ...(skipLabeller ? { skipLabeller: true } : {}) },
        signal,
      ),
    );
    return res as unknown as PageAnalysis;
  }

  async renderPage(
    filePath: string,
    page: number,
    options: { maxSide?: number; signal?: AbortSignal } = {},
  ): Promise<RenderedPage> {
    const { maxSide = 1400, signal } = options;
    const res = await this.runSerialized(() =>
      this.request({ cmd: "render_page", filePath, page, maxSide }, signal),
    );
    return res as unknown as RenderedPage;
  }

  async dispose(): Promise<void> {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    const child = this.child;
    this.child = null;
    if (!child || child.killed || child.exitCode !== null) return;

    await new Promise<void>((resolve) => {
      const killTimer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // ignore
        }
        resolve();
      }, 1500);
      child.once("exit", () => {
        clearTimeout(killTimer);
        resolve();
      });
      try {
        child.stdin.write(`${JSON.stringify({ id: "shutdown", cmd: "shutdown" })}\n`);
        child.stdin.end();
      } catch {
        clearTimeout(killTimer);
        child.kill("SIGKILL");
        resolve();
      }
    });
  }
}

const GLOBAL_DOC_HELPER_KEY = "__synapseLocalDocHelperClient__";

export function getSharedDocHelperClient(): DocHelperClient {
  const g = globalThis as Record<string, unknown>;
  let client = g[GLOBAL_DOC_HELPER_KEY] as DocHelperClient | undefined;
  if (!client) {
    client = new DocHelperClient();
    g[GLOBAL_DOC_HELPER_KEY] = client;
    process.once("exit", () => {
      void client?.dispose();
    });
  }
  return client;
}
