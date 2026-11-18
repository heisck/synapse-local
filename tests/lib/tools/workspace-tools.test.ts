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
