import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildCourseMap, findMissingWindowPages } from "@/lib/plan/build-course-map";
import { PlanStore } from "@/lib/plan/plan-store";
import { listAllTrailNodes } from "@/lib/plan/plan-types";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";

const FINGERPRINT = "b".repeat(64);

function makeWorkstation(pageCount: number): WorkstationRecord {
  return {
    id: "ws-compilers",
    name: "Compilers.pdf",
    filePath: "/tmp/Compilers.pdf",
    format: "pdf",
    fingerprint: FINGERPRINT,
    pageCount,
    currentPage: 1,
    active: true,
    createdAt: "2026-12-12T00:00:00.000Z",
    lastOpenedAt: "2026-12-12T00:00:00.000Z",
  };
}

describe("buildCourseMap", () => {
  const tempDirs: string[] = [];

  afterEach(async () => {
    while (tempDirs.length) {
      await fs.rm(tempDirs.pop()!, { recursive: true, force: true });
    }
  });

  it("builds sequential windows, recovers omitted pages via patch, and appends activities, section exams, and final recap", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-plan-map-"));
    tempDirs.push(dir);
    const store = new PlanStore(dir);

    const extractPages = vi.fn(async (_ws, opts) => {
      const start = opts?.startPage ?? 1;
      const end = opts?.endPage ?? 10;
      return Array.from({ length: end - start + 1 }, (_, i) => ({
        page: start + i,
        title: `Slide ${start + i}`,
        text: `Important concept on slide ${start + i}`,
        hasDiagram: (start + i) === 4,
        mode: "digital-fast" as const,
        fromCache: false,
      }));
    });

    const callModelJson = vi.fn(async ({ label }: { label: string }) => {
      if (label === "map-window-1-5") {
        // Deliberately omit page 4 so the zero-skip patch gate must fire!
        return {
          courseTitle: "Intro to Compilers",
          units: [
            {
              sectionTitle: "Front End",
              sectionSummary: "Scanning and parsing source code",
              title: "Lexical Analysis",
              goal: "Turn characters into tokens",
              kind: "lesson",
              pages: [2, 3],
              concepts: ["Lexer", "Tokens"],
              estimatedMinutes: 4,
            },
            {
              sectionTitle: "Front End",
              title: "Parsing Basics",
              goal: "Build a syntax tree",
              kind: "lesson",
              pages: [5],
              concepts: ["AST"],
              estimatedMinutes: 4,
            },
          ],
          skipped: [{ page: 1, reason: "Title slide" }],
        };
      }
      if (label === "map-patch-1-5") {
        return {
          placements: [
            {
              page: 4,
              action: "new",
              title: "Tokenizing Worked Example",
              goal: "Trace a real expression into tokens",
              concepts: ["Token trace"],
            },
          ],
        };
      }
      if (label === "map-window-6-8") {
        return {
          units: [
            {
              sectionTitle: "Code Generation",
              sectionSummary: "Turning IR into machine code",
              continuePreviousSection: false,
              title: "Target Machine Code",
              goal: "Emit instructions from IR",
              kind: "illustration",
              pages: [6, 7, 8],
              concepts: ["Codegen", "Registers"],
              estimatedMinutes: 5,
            },
          ],
          skipped: [],
        };
      }
      throw new Error(`Unexpected call: ${label}`);
    });

    const snapshots: number[] = [];
    const map = await buildCourseMap({
      workstation: makeWorkstation(8),
      providerId: "claude-code",
      model: "sonnet",
      windowSize: 5,
      store,
      extractPages,
      callModelJson: callModelJson as never,
      onProgress: (ev) => {
        if (ev.map) snapshots.push(ev.map.mappedThroughPage);
      },
    });

    expect(map.title).toBe("Intro to Compilers");
    expect(map.status).toBe("ready");
    expect(map.mappedThroughPage).toBe(8);
    expect(snapshots).toEqual([5, 8]);

    // Verify 100% page coverage: pages 1..8 are all either taught or explicitly skipped.
    const nodes = listAllTrailNodes(map);
    const taughtPages = new Set(nodes.flatMap((n) => n.pages));
    const skippedPages = new Set(map.skippedPages.map((s) => s.page));
    for (let p = 1; p <= 8; p++) {
      expect(taughtPages.has(p) || skippedPages.has(p)).toBe(true);
    }
    expect(skippedPages.has(1)).toBe(true);
    expect(taughtPages.has(4)).toBe(true);

    // Verify trail includes lessons, illustration, practice activities, section exams, and final recap!
    const kinds = nodes.map((n) => n.kind);
    expect(kinds).toContain("lesson");
    expect(kinds).toContain("illustration");
    expect(kinds).toContain("activity");
    expect(kinds.filter((k) => k === "exam").length).toBe(2);
    expect(kinds[kinds.length - 1]).toBe("recap");

    // Verify saved to disk.
    const saved = await store.getMap(FINGERPRINT);
    expect(saved?.title).toBe("Intro to Compilers");
  });

  it("falls back deterministically when the patch call fails so zero slides are ever lost", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-plan-fallback-"));
    tempDirs.push(dir);
    const store = new PlanStore(dir);

    const map = await buildCourseMap({
      workstation: makeWorkstation(3),
      providerId: "codex",
      model: "gpt-6-luna",
      windowSize: 5,
      store,
      extractPages: vi.fn(async () => [
        { page: 1, title: "Intro", text: "Hello", hasDiagram: false, mode: "digital-fast" as const, fromCache: false },
        { page: 2, title: "Forgotten Slide", text: "Critical formula", hasDiagram: true, mode: "digital-crop" as const, fromCache: false },
        { page: 3, title: "Blank", text: "", hasDiagram: false, mode: "digital-fast" as const, fromCache: false },
      ]),
      callModelJson: vi.fn(async ({ label }: { label: string }) => {
        if (label.startsWith("map-patch")) throw new Error("Simulated patch timeout");
        return {
          units: [{ sectionTitle: "Unit 1", title: "Intro", goal: "Start", kind: "lesson", pages: [1], concepts: ["Intro"] }],
          skipped: [],
        };
      }) as never,
    });

    const nodes = listAllTrailNodes(map);
    expect(nodes.some((n) => n.pages.includes(2))).toBe(true);
    expect(map.skippedPages.some((s) => s.page === 3)).toBe(true);
  });

  it("cleans malformed model JSON instead of failing the build: wrong types, null units and long concepts", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-plan-malformed-"));
    tempDirs.push(dir);
    const map = await buildCourseMap({
      workstation: makeWorkstation(4),
      providerId: "codex",
      model: "gpt-6-luna",
      windowSize: 5,
      store: new PlanStore(dir),
      extractPages: vi.fn(async () => [1, 2, 3, 4].map((page) => ({
        page, title: `Slide ${page}`, text: "Text", hasDiagram: false, mode: "digital-fast" as const, fromCache: false,
      }))),
      callModelJson: vi.fn(async ({ label }: { label: string }) => {
        if (label.startsWith("map-patch")) {
          return { placements: [null, { page: 3, action: "new", title: 42, goal: {}, concepts: [7, "  Pumps  ", "x".repeat(500)] }, { page: 4, action: "skip", reason: ["cover"] }] };
        }
        return {
          courseTitle: { name: "not text" },
          units: [null, 5, { sectionTitle: 9, sectionSummary: [], title: { t: 1 }, goal: 3, kind: "lesson", pages: [1, 2], concepts: [null, 12, " Heart "] }],
          skipped: [null],
        };
      }) as never,
    });

    const nodes = listAllTrailNodes(map);
    const first = nodes.find((node) => node.pages.includes(1))!;
    expect(first).toMatchObject({ title: "Slide 1", goal: "Understand Slide 1", concepts: ["Heart"] });
    expect(map.sections[0].title).toBe("Core Foundations");
    const patched = nodes.find((node) => node.pages.includes(3))!;
    expect(patched).toMatchObject({ title: "Slide 3", goal: "Understand Slide 3" });
    expect(patched.concepts).toEqual(["Pumps", "x".repeat(80)]);
    expect(map.skippedPages).toContainEqual({ page: 4, reason: "Non-examinable slide" });
  });

  /** Fake slides and a fake model that puts every page of a window in its own lesson of one section. */
  function oneSectionDeck() {
    const extractPages = vi.fn(async (_ws: unknown, opts?: { startPage?: number; endPage?: number }) => {
      const start = opts?.startPage ?? 1;
      const end = opts?.endPage ?? start;
      return Array.from({ length: end - start + 1 }, (_, i) => ({
        page: start + i,
        title: `Slide ${start + i}`,
        text: `Concept ${start + i}`,
        hasDiagram: start + i === 2,
        mode: "digital-fast" as const,
        fromCache: false,
      }));
    });
    const windowReply = (label: string) => {
      const [, from, to] = /map-window-(\d+)-(\d+)/.exec(label)!.map(Number);
      return {
        units: Array.from({ length: to - from + 1 }, (_, i) => ({
          sectionTitle: "Basics",
          continuePreviousSection: true,
          title: `Lesson ${from + i}`,
          goal: "Learn it",
          kind: "lesson",
          pages: [from + i],
          concepts: [`Concept ${from + i}`],
        })),
        skipped: [],
      };
    };
    return { extractPages, windowReply };
  }

  async function tempStore(): Promise<PlanStore> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "synapse-plan-ids-"));
    tempDirs.push(dir);
    return new PlanStore(dir);
  }

  it("keeps every level id on the same level while later windows extend the open section", async () => {
    const { extractPages, windowReply } = oneSectionDeck();
    const snapshots: Array<Map<string, string>> = [];
    const map = await buildCourseMap({
      workstation: makeWorkstation(15),
      providerId: "claude-code",
      model: "sonnet",
      windowSize: 5,
      store: await tempStore(),
      extractPages: extractPages as never,
      callModelJson: vi.fn(async ({ label }: { label: string }) => windowReply(label)) as never,
      onProgress: (ev) => {
        if (ev.map) snapshots.push(new Map(listAllTrailNodes(ev.map).map((n) => [n.id, `${n.kind}:${n.title}`])));
      },
    });

    const final = new Map(listAllTrailNodes(map).map((n) => [n.id, `${n.kind}:${n.title}`]));
    expect(snapshots).toHaveLength(3);
    for (const snapshot of snapshots.slice(0, -1)) {
      expect([...snapshot.values()].some((v) => v.startsWith("exam:"))).toBe(false);
      for (const [id, level] of snapshot) expect(final.get(id)).toBe(level);
    }
    expect([...final.values()].filter((v) => v.startsWith("exam:"))).toHaveLength(1);
  });

  it("resumes an interrupted build from the next window and ends with the same trail as one clean build", async () => {
    const { extractPages, windowReply } = oneSectionDeck();
    const store = await tempStore();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});

    const failingSecondWindow = vi.fn(async ({ label }: { label: string }) => {
      if (label === "map-window-6-10") throw new Error("CLI quit");
      return windowReply(label);
    });
    const base = { workstation: makeWorkstation(10), providerId: "claude-code" as const, model: "sonnet", windowSize: 5, store };
    await expect(
      buildCourseMap({ ...base, extractPages: extractPages as never, callModelJson: failingSecondWindow as never }),
    ).rejects.toThrow("CLI quit");
    expect(failingSecondWindow.mock.calls.map(([req]) => req.label)).toEqual(["map-window-1-5", "map-window-6-10", "map-window-6-10"]);
    expect((await store.getMap(FINGERPRINT))?.status).toBe("building");

    const resumedCalls = vi.fn(async ({ label }: { label: string }) => windowReply(label));
    const resumed = await buildCourseMap({ ...base, extractPages: extractPages as never, callModelJson: resumedCalls as never });
    expect(resumedCalls.mock.calls.map(([req]) => req.label)).toEqual(["map-window-6-10"]);

    await store.deletePlan(FINGERPRINT);
    const clean = await buildCourseMap({
      ...base,
      extractPages: extractPages as never,
      callModelJson: vi.fn(async ({ label }: { label: string }) => windowReply(label)) as never,
    });
    const strip = (m: typeof clean) => ({ ...m, updatedAt: "" });
    expect(strip(resumed)).toEqual(strip(clean));
    expect(listAllTrailNodes(resumed).find((n) => n.title === "Lesson 2")?.hasDiagram).toBe(true);
  });

  it("retries a window once when the first reply fails", async () => {
    const { extractPages, windowReply } = oneSectionDeck();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    let failures = 0;
    const map = await buildCourseMap({
      workstation: makeWorkstation(3),
      providerId: "claude-code",
      model: "sonnet",
      windowSize: 5,
      store: await tempStore(),
      extractPages: extractPages as never,
      callModelJson: vi.fn(async ({ label }: { label: string }) => {
        if (failures++ === 0) throw new Error("Model reply was not JSON");
        return windowReply(label);
      }) as never,
    });
    expect(map.status).toBe("ready");
    expect(listAllTrailNodes(map).filter((n) => n.kind === "lesson")).toHaveLength(3);
  });

  it("identifies missing pages accurately", () => {
    expect(findMissingWindowPages([1, 2, 3, 4], [{ pages: [1, 3] }], [{ page: 4, reason: "blank" }])).toEqual([2]);
  });
});
