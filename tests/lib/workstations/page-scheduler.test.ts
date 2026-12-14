import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DocHelperCancelledError } from "@/lib/documents/doc-helper-client";
import type { PageAnalysis } from "@/lib/documents/document-types";
import { OCR_ENGINE_VERSION, PageCache } from "@/lib/documents/page-cache";
import { PageScheduler, WorkstationInactiveError } from "@/lib/workstations/page-scheduler";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";

/** Which workstation the fake store has active; most tests keep every workstation they use active. */
let activeIdInStore: string | null = null;
const activeInStore = async (id: string) => activeIdInStore === null || activeIdInStore === id;

function makeWs(id: string, active: boolean, fpChar = "a"): WorkstationRecord {
  return {
    id,
    name: id,
    filePath: `/tmp/${id}.pdf`,
    format: "pdf",
    fingerprint: fpChar.repeat(64),
    pageCount: 60,
    currentPage: 1,
    active,
    createdAt: "2026-11-18T00:00:00Z",
    lastOpenedAt: "2026-11-18T00:00:00Z",
  };
}

function makeAnalysis(page: number): PageAnalysis {
  return {
    page,
    format: "pdf",
    size: { width: 1280, height: 720 },
    mode: "digital-fast",
    lines: [],
    elements: [],
    rawText: `Slide ${page}`,
    timingsMs: { totalMs: 5 },
    rssMb: 90,
    peakMb: 92,
    engineVersion: OCR_ENGINE_VERSION,
  };
}

describe("PageScheduler", () => {
  const dirs: string[] = [];

  afterEach(async () => {
    activeIdInStore = null;
    while (dirs.length) {
      await fs.rm(dirs.pop()!, { recursive: true, force: true });
    }
  });

  it("refuses inactive workstations so uploaded/unused files never run OCR", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-sched-"));
    dirs.push(dir);
    let calls = 0;
    const scheduler = new PageScheduler(
      {
        processPage: async (_p, page) => {
          calls++;
          return makeAnalysis(page);
        },
      },
      new PageCache(dir),
      activeInStore,
    );

    await expect(scheduler.requestPage(makeWs("ws-idle", false), 1)).rejects.toBeInstanceOf(
      WorkstationInactiveError,
    );
    expect(calls).toBe(0);
  });

  it("cancels page 5 immediately when jumping to page 47 and caches page 47 only", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-sched-"));
    dirs.push(dir);
    const cache = new PageCache(dir);
    const abortedPages: number[] = [];
    let processCalls = 0;

    const scheduler = new PageScheduler(
      {
        processPage: (_filePath, page, opts = {}) =>
          new Promise((resolve, reject) => {
            processCalls++;
            if (page === 5) {
              opts.signal?.addEventListener("abort", () => {
                abortedPages.push(5);
                reject(new DocHelperCancelledError());
              });
              return;
            }
            setTimeout(() => resolve(makeAnalysis(page)), 5);
          }),
      },
      cache,
      activeInStore,
    );

    const ws = makeWs("ws-1", true);
    const p5 = scheduler.requestPage(ws, 5);
    await new Promise((r) => setTimeout(r, 10));
    const p47 = scheduler.requestPage(ws, 47);

    await expect(p5).rejects.toBeInstanceOf(DocHelperCancelledError);
    const res47 = await p47;
    expect(res47.page).toBe(47);
    expect(abortedPages).toEqual([5]);

    // Revisiting page 47 hits disk cache with zero new processPage calls
    const res47Cached = await scheduler.requestPage(ws, 47);
    expect(res47Cached.rawText).toBe("Slide 47");
    expect(processCalls).toBe(2);
    expect(await cache.get(ws.fingerprint, 5)).toBeNull();
  });

  it("cancels active workstation work immediately when switching workstations", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-sched-"));
    dirs.push(dir);
    let aborted = false;

    const scheduler = new PageScheduler(
      {
        processPage: (_filePath, _page, opts = {}) =>
          new Promise((_resolve, reject) => {
            opts.signal?.addEventListener("abort", () => {
              aborted = true;
              reject(new DocHelperCancelledError());
            });
          }),
      },
      new PageCache(dir),
      activeInStore,
    );

    const ws1 = makeWs("ws-1", true, "a");
    activeIdInStore = "ws-1";
    const pending = scheduler.requestPage(ws1, 1);
    await new Promise((r) => setTimeout(r, 10));
    // Another route opens ws-2; its first page request stops ws-1's work.
    activeIdInStore = "ws-2";
    void scheduler.requestPage(makeWs("ws-2", true, "b"), 1).catch(() => undefined);

    await expect(pending).rejects.toBeInstanceOf(DocHelperCancelledError);
    expect(aborted).toBe(true);

    // A stale ws1 snapshot must be rejected instead of resurrecting ws1
    await expect(scheduler.requestPage(ws1, 2)).rejects.toBeInstanceOf(WorkstationInactiveError);
  });

  it("serves the workstation a route activated without telling the scheduler", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-sched-"));
    dirs.push(dir);
    const scheduler = new PageScheduler({ processPage: async (_p, page) => makeAnalysis(page) }, new PageCache(dir), activeInStore);

    activeIdInStore = "ws-1";
    await scheduler.requestPage(makeWs("ws-1", true, "a"), 1);
    activeIdInStore = "ws-2";

    expect((await scheduler.requestPage(makeWs("ws-2", true, "b"), 4)).page).toBe(4);
  });

  it("reads the page again when the cache only holds Plan's unlabelled quick read", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-sched-"));
    dirs.push(dir);
    const cache = new PageCache(dir);
    let processCalls = 0;
    const scheduler = new PageScheduler(
      { processPage: async (_p, page) => (processCalls++, makeAnalysis(page)) },
      cache,
      activeInStore,
    );
    const ws = makeWs("ws-1", true);
    await cache.set(ws.fingerprint, 3, makeAnalysis(3), false, false);

    await scheduler.requestPage(ws, 3);
    await scheduler.requestPage(ws, 3);

    expect(processCalls).toBe(1);
  });

  it("coalesces concurrent identical requests during async cache lookup", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-sched-"));
    dirs.push(dir);
    let processCalls = 0;

    const scheduler = new PageScheduler(
      {
        processPage: async (_p, page) => {
          processCalls++;
          return makeAnalysis(page);
        },
      },
      new PageCache(dir),
      activeInStore,
    );

    const ws = makeWs("ws-coal", true);
    const [a, b] = await Promise.all([scheduler.requestPage(ws, 9), scheduler.requestPage(ws, 9)]);
    expect(a.page).toBe(9);
    expect(b.page).toBe(9);
    expect(processCalls).toBe(1);
  });
});
