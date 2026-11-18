import { describe, expect, it, vi } from "vitest";
import type { PageAnalysis } from "@/lib/documents/document-types";
import { WorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { buildWorkspaceSystemPrompt, executeWorkspaceTool } from "@/lib/tools/workspace-tools";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";

const WS: WorkstationRecord = {
  id: "ws-1",
  name: "Physiology II",
  filePath: "/tmp/phys.pdf",
  format: "pdf",
  fingerprint: "a".repeat(64),
  pageCount: 25,
  currentPage: 1,
  active: true,
  createdAt: "2026-11-18T00:00:00Z",
  lastOpenedAt: "2026-11-18T00:00:00Z",
};

const PAGE_12: PageAnalysis = {
  page: 12,
  format: "pdf",
  size: { width: 1280, height: 720 },
  mode: "digital-crop",
  lines: [{ text: "Action Potential", position: { x: 0.08, y: 0.05, width: 0.7, height: 0.1 } }],
  elements: [
    { id: "heading_1", type: "heading", text: "Action Potential", box: { x: 0.08, y: 0.05, width: 0.7, height: 0.1 } },
    { id: "example_1", type: "example", text: "Example 1: Na+ influx", box: { x: 0.12, y: 0.45, width: 0.5, height: 0.25 } },
  ],
  rawText: "Action Potential\nExample 1: Na+ influx",
  timingsMs: { totalMs: 25 },
  rssMb: 95,
  peakMb: 110,
  engineVersion: "synapse-local-ocr-v1",
};

describe("workspace tools", () => {
  it("separates displaying a page (show_page) from perceiving it (perceive_page)", async () => {
    const session = new WorkspaceSessionStore();
    const processPage = vi.fn(async () => PAGE_12);
    const setWorkstationPage = vi.fn(async () => ({ ...WS, currentPage: 12 }));
    const deps = {
      getActiveWorkstation: async () => WS,
      setWorkstationPage,
      processPage,
      renderPageDataUrl: async () => "data:image/png;base64,AAA",
      getUiState: () => session.getState("s1"),
      applyCommand: (cmd: Parameters<WorkspaceSessionStore["applyCommand"]>[1]) => session.applyCommand("s1", cmd),
    };

    const shown = await executeWorkspaceTool("show_page", { page: 12 }, deps);
    expect(shown.ok).toBe(true);
    expect(shown.result.rawText).toBeUndefined();
    expect(processPage).not.toHaveBeenCalled();
    expect(session.getState("s1").viewerVisible).toBe(true);
    expect(session.getState("s1").page).toBe(12);

    const perceived = await executeWorkspaceTool("perceive_page", { includeImageFallback: true }, deps);
    expect(perceived.ok).toBe(true);
    expect(processPage).toHaveBeenCalledTimes(1);
    expect(perceived.result.rawText).toContain("Example 1");
    expect(perceived.imageUrl).toBe("data:image/png;base64,AAA");
  });

  it("focuses viewport onto labeled elements and recovers with helpful error on missing ID", async () => {
    const session = new WorkspaceSessionStore();
    session.applyCommand("s1", { type: "show_page", page: 12, workstationId: "ws-1" });
    const deps = {
      getActiveWorkstation: async () => WS,
      setWorkstationPage: async () => WS,
      processPage: async () => PAGE_12,
      getUiState: () => session.getState("s1"),
      applyCommand: (cmd: Parameters<WorkspaceSessionStore["applyCommand"]>[1]) => session.applyCommand("s1", cmd),
    };

    const focused = await executeWorkspaceTool("set_viewport", { focusElementId: "example_1" }, deps);
    expect(focused.ok).toBe(true);
    expect(session.getState("s1").focusElementId).toBe("example_1");
    expect(session.getState("s1").zoom).toBeGreaterThan(1.2);

    const bad = await executeWorkspaceTool("set_viewport", { focusElementId: "missing_9" }, deps);
    expect(bad.ok).toBe(false);
    expect(String(bad.result.error)).toContain("heading_1, example_1");
  });

  it("applies layout, hide_page, screen sharing, and generates concise voice system prompt", async () => {
    const session = new WorkspaceSessionStore();
    const deps = {
      getActiveWorkstation: async () => WS,
      setWorkstationPage: async () => WS,
      processPage: async () => PAGE_12,
      getUiState: () => session.getState("s1"),
      applyCommand: (cmd: Parameters<WorkspaceSessionStore["applyCommand"]>[1]) => session.applyCommand("s1", cmd),
    };

    await executeWorkspaceTool("set_layout", { layout: "visual-left", size: "balanced" }, deps);
    expect(session.getState("s1").layout).toBe("visual-left");
    expect(session.getState("s1").size).toBe("balanced");

    await executeWorkspaceTool("set_layout", { layout: "visual-only" }, deps);
    expect(session.getState("s1").showText).toBe(false);
    expect(session.getState("s1").size).toBe("large");

    await executeWorkspaceTool("set_screen_sharing", { enabled: true }, deps);
    expect(session.getState("s1").screenSharingEnabled).toBe(true);

    await executeWorkspaceTool("hide_page", {}, deps);
    expect(session.getState("s1").viewerVisible).toBe(false);

    const prompt = buildWorkspaceSystemPrompt(WS, session.getState("s1"));
    expect(prompt).toContain("streaming voice interface");
    expect(prompt).toContain("Physiology II");
  });
});

describe("workspace geometry tools", () => {
  function geometryDeps(overrides: Partial<Parameters<typeof executeWorkspaceTool>[2]> = {}) {
    const session = new WorkspaceSessionStore();
    return {
      getActiveWorkstation: async () => WS,
      setWorkstationPage: vi.fn(async () => WS),
      processPage: vi.fn(async () => PAGE_12),
      renderPageDataUrl: async () => "data:image/png;base64,AAA",
      getUiState: () => session.getState("s1"),
      applyCommand: vi.fn((cmd: Parameters<WorkspaceSessionStore["applyCommand"]>[1]) => session.applyCommand("s1", cmd)),
      ...overrides,
    };
  }

  it("returns the browser's measured scene for get_workspace_state and passes the target through", async () => {
    const inspectScene = vi.fn(async () => ({ status: "measured", clippedEdges: { top: true, bottom: false } }));
    const result = await executeWorkspaceTool("get_workspace_state", { targetId: "heading_1" }, geometryDeps({ inspectScene }));
    expect(inspectScene).toHaveBeenCalledWith("heading_1");
    expect(result).toEqual({ ok: true, result: { status: "measured", clippedEdges: { top: true, bottom: false } } });
  });

  it("reports a clear error for get_workspace_state when no browser workspace can measure", async () => {
    const result = await executeWorkspaceTool("get_workspace_state", {}, geometryDeps());
    expect(result).toEqual({ ok: false, result: { error: "No connected workspace." } });
  });

  it("reads the page index from the requested page and refuses a page outside the document", async () => {
    const readPageIndex = vi.fn(async () => ({ pageCount: 25, pages: [], nextPage: null }));
    const deps = geometryDeps({ readPageIndex });
    expect(await executeWorkspaceTool("get_page_index", { startPage: 21 }, deps)).toMatchObject({ ok: true });
    expect(readPageIndex).toHaveBeenCalledWith(WS, 21);
    expect(await executeWorkspaceTool("get_page_index", { startPage: 26 }, deps)).toEqual({
      ok: false, result: { error: "startPage must be between 1 and 25." },
    });
    expect(await executeWorkspaceTool("get_page_index", { startPage: 1.5 }, deps)).toMatchObject({ ok: false });
    expect(await executeWorkspaceTool("get_page_index", {}, geometryDeps())).toEqual({
      ok: false, result: { error: "Page index unavailable." },
    });
  });

  it("sends fill plus scroll-to-bottom to the viewer and returns the measured edges, not the requested ones", async () => {
    const inspectScene = vi.fn(async () => ({
      status: "measured", mode: "fill", scroll: { y: 742, maxY: 742 }, clippedEdges: { top: true, bottom: false },
    }));
    const deps = geometryDeps({ inspectScene });
    const result = await executeWorkspaceTool("set_viewport", { mode: "fill", scroll: "bottom" }, deps);
    expect(deps.applyCommand).toHaveBeenCalledWith(expect.objectContaining({ type: "set_viewport", mode: "fill", scroll: "bottom", zoom: 1 }));
    expect(result.result).toMatchObject({ mode: "fill", status: "measured", actualMode: "fill", scroll: { y: 742, maxY: 742 }, clippedEdges: { top: true, bottom: false } });
    expect(deps.getUiState().mode).toBe("fill");
  });

  it("resets to fit and rejects an unknown sizing mode or scroll edge", async () => {
    const deps = geometryDeps();
    await executeWorkspaceTool("set_viewport", { mode: "fill" }, deps);
    await executeWorkspaceTool("set_viewport", { reset: true }, deps);
    expect(deps.getUiState().mode).toBe("fit");
    expect(await executeWorkspaceTool("set_viewport", { mode: "stretch" }, deps)).toEqual({ ok: false, result: { error: "Unknown page sizing mode." } });
    expect(await executeWorkspaceTool("set_viewport", { scroll: "left" }, deps)).toEqual({ ok: false, result: { error: "scroll must be top or bottom." } });
  });
});

describe("misnamed tool arguments", () => {
  it.each([
    ["get_page_index", { page: 21 }, "get_page_index has no argument page. Call it as get_page_index(startPage?: integer >=1)."],
    ["perceive_page", { pageNumber: 3 }, "perceive_page has no argument pageNumber. Call it as perceive_page(page?: integer >=1, includeImageFallback?: boolean)."],
    ["show_page", { pageNumber: 12 }, "show_page has no argument pageNumber. Call it as show_page(page: integer >=1)."],
  ])("refuses %s %j and names the real arguments instead of silently ignoring them", async (tool, args, error) => {
    const applyCommand = vi.fn();
    const result = await executeWorkspaceTool(tool, args, {
      getActiveWorkstation: async () => WS, setWorkstationPage: vi.fn(), processPage: vi.fn(),
      readPageIndex: vi.fn(), getUiState: vi.fn(), applyCommand,
    } as never);
    expect(result).toEqual({ ok: false, result: { error } });
    expect(applyCommand).not.toHaveBeenCalled();
  });

  it("still accepts the real argument names", async () => {
    const readPageIndex = vi.fn(async () => ({ pages: [] }));
    const result = await executeWorkspaceTool("get_page_index", { startPage: 21 }, {
      getActiveWorkstation: async () => WS, setWorkstationPage: vi.fn(), processPage: vi.fn(), readPageIndex, getUiState: vi.fn(), applyCommand: vi.fn(),
    } as never);
    expect(result.ok).toBe(true);
    expect(readPageIndex).toHaveBeenCalledWith(WS, 21);
  });
});

describe("set_layout sizing and mascot", () => {
  function layoutDeps(inspectScene?: () => Promise<Record<string, unknown>>) {
    const session = new WorkspaceSessionStore();
    session.applyCommand("s1", { type: "set_layout", layout: "visual-left", size: "large", showText: true });
    return {
      getActiveWorkstation: async () => WS, setWorkstationPage: vi.fn(async () => WS), processPage: vi.fn(async () => PAGE_12),
      renderPageDataUrl: async () => "data:image/png;base64,AAA", getUiState: () => session.getState("s1"),
      applyCommand: vi.fn((cmd: Parameters<WorkspaceSessionStore["applyCommand"]>[1]) => session.applyCommand("s1", cmd)),
      ...(inspectScene ? { inspectScene } : {}),
    };
  }

  it("sizes the slide box and moves the mascot without changing the layout, and reports measured panels", async () => {
    const panels = [{ id: "slide", bounds: { x: 0, y: 0, width: 614, height: 500 } }];
    const deps = layoutDeps(async () => ({ status: "measured", viewport: { width: 1536 }, panels }));
    const result = await executeWorkspaceTool("set_layout", { visualWidthPercent: 40, mascotCorner: "top-right" }, deps);
    expect(deps.applyCommand).toHaveBeenCalledWith({ type: "set_layout", layout: "visual-left", size: "large", showText: true, visualWidth: 40, mascotCorner: "top-right" });
    expect(result.result).toMatchObject({ visualWidth: 40, mascotCorner: "top-right", status: "measured", panels });
  });

  it("wraps the slide box around the page, or gives it back its layout width", async () => {
    const deps = layoutDeps();
    await executeWorkspaceTool("set_layout", { fitVisualToContent: true }, deps);
    expect(deps.applyCommand).toHaveBeenLastCalledWith(expect.objectContaining({ visualWidth: "content" }));
    await executeWorkspaceTool("set_layout", { fitVisualToContent: false }, deps);
    expect(deps.applyCommand).toHaveBeenLastCalledWith(expect.objectContaining({ visualWidth: "auto" }));
  });

  it.each([
    [{ visualWidthPercent: 5 }, /between 20 and 90/],
    [{ visualWidthPercent: "40%" }, /between 20 and 90/],
    [{ mascotCorner: "middle" }, /mascotCorner must be one of/],
    [{ fitVisualToContent: "yes" }, /true or false/],
    [{}, /at least one of/],
    [{ layout: "diagonal" }, /layout must be one of/],
  ])("refuses %j", async (args, message) => {
    const deps = layoutDeps();
    const result = await executeWorkspaceTool("set_layout", args, deps);
    expect(result.ok).toBe(false);
    expect(JSON.stringify(result.result)).toMatch(message);
    expect(deps.applyCommand).not.toHaveBeenCalled();
  });
});
