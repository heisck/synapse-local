import { describe, expect, it, vi } from "vitest";
import { WorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { WORKSPACE_TOOLS, describeBoard, buildWorkspaceSystemPrompt, describeToolsForGenericCaller, describeWorkspaceNow, executeWorkspaceTool, KEEP_TEACHING_PARTS_PER_REPLY, cutForModel } from "@/lib/tools/workspace-tools";
import { PHYSIOLOGY_WORKSTATION, ACTION_POTENTIAL_PAGE } from "../../support/workspace-fixtures";

describe("workspace tools", () => {
  it("separates displaying a page (show_page) from perceiving it (perceive_page)", async () => {
    const session = new WorkspaceSessionStore();
    const processPage = vi.fn(async () => ACTION_POTENTIAL_PAGE);
    const setWorkstationPage = vi.fn(async () => ({ ...PHYSIOLOGY_WORKSTATION, currentPage: 12 }));
    const deps = {
      getActiveWorkstation: async () => PHYSIOLOGY_WORKSTATION,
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

  it("returns the words of a slide already read with show_page, without starting a read (r5 eval)", async () => {
    const session = new WorkspaceSessionStore();
    const processPage = vi.fn(async () => ACTION_POTENTIAL_PAGE);
    const deps = {
      getActiveWorkstation: async () => PHYSIOLOGY_WORKSTATION,
      setWorkstationPage: async () => ({ ...PHYSIOLOGY_WORKSTATION, currentPage: 12 }),
      processPage,
      readCachedPage: vi.fn(async (_ws: typeof PHYSIOLOGY_WORKSTATION, page: number) => (page === 12 ? ACTION_POTENTIAL_PAGE : null)),
      getUiState: () => session.getState("s1"),
      applyCommand: (cmd: Parameters<WorkspaceSessionStore["applyCommand"]>[1]) => session.applyCommand("s1", cmd),
    };

    const read = await executeWorkspaceTool("show_page", { page: 12 }, deps);
    expect(read.result).toMatchObject({ displayed: true, page: 12, words: "Action Potential\nExample 1: Na+ influx" });
    const unread = await executeWorkspaceTool("show_page", { page: 3 }, deps);
    expect(unread.ok).toBe(true);
    expect(unread.result.words).toBeUndefined();
    expect(processPage).not.toHaveBeenCalled();

    session.syncContext("s1", { slidesHiddenByLearner: true, viewerVisible: false });
    const hidden = await executeWorkspaceTool("show_page", { page: 12 }, deps);
    expect(hidden.result).toMatchObject({ displayed: false, words: expect.stringContaining("Example 1") });
  });

  it("tells the model to explain a turned slide before its next tool call, only when the slide's words came back (p11h: 18.8 s silence)", async () => {
    const session = new WorkspaceSessionStore();
    const deps = () => ({
      getActiveWorkstation: async () => PHYSIOLOGY_WORKSTATION,
      setWorkstationPage: async () => ({ ...PHYSIOLOGY_WORKSTATION, currentPage: 12 }),
      processPage: async () => ACTION_POTENTIAL_PAGE,
      readCachedPage: async (_ws: typeof PHYSIOLOGY_WORKSTATION, page: number) => (page === 12 ? ACTION_POTENTIAL_PAGE : null),
      getUiState: () => session.getState("s1"),
      applyCommand: (cmd: Parameters<WorkspaceSessionStore["applyCommand"]>[1]) => session.applyCommand("s1", cmd),
    });
    expect(String((await executeWorkspaceTool("show_page", { page: 12 }, deps())).result.next)).toContain("before you build its box");
    expect((await executeWorkspaceTool("show_page", { page: 3 }, deps())).result.next).toBeUndefined();
    session.syncContext("s1", { slidesHiddenByLearner: true, viewerVisible: false });
    expect(String((await executeWorkspaceTool("show_page", { page: 12 }, deps())).result.next)).toContain("before you build its box");
  });

  it("still turns the page when the cache cannot be read, and says why in the log", async () => {
    const session = new WorkspaceSessionStore();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const deps = {
      getActiveWorkstation: async () => PHYSIOLOGY_WORKSTATION,
      setWorkstationPage: async () => ({ ...PHYSIOLOGY_WORKSTATION, currentPage: 12 }),
      processPage: async () => ACTION_POTENTIAL_PAGE,
      readCachedPage: async () => { throw new Error("EACCES"); },
      getUiState: () => session.getState("s1"),
      applyCommand: (cmd: Parameters<WorkspaceSessionStore["applyCommand"]>[1]) => session.applyCommand("s1", cmd),
    };
    const shown = await executeWorkspaceTool("show_page", { page: 12 }, deps);
    expect(shown.ok).toBe(true);
    expect(shown.result.words).toBeUndefined();
    expect(session.getState("s1").page).toBe(12);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("could not read the shown page"), expect.objectContaining({ page: 12, error: "EACCES" }));
    warn.mockRestore();
  });

  it("focuses viewport onto labeled elements and recovers with helpful error on missing ID", async () => {
    const session = new WorkspaceSessionStore();
    session.applyCommand("s1", { type: "show_page", page: 12, workstationId: "ws-1" });
    const deps = {
      getActiveWorkstation: async () => PHYSIOLOGY_WORKSTATION,
      setWorkstationPage: async () => PHYSIOLOGY_WORKSTATION,
      processPage: async () => ACTION_POTENTIAL_PAGE,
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
      getActiveWorkstation: async () => PHYSIOLOGY_WORKSTATION,
      setWorkstationPage: async () => PHYSIOLOGY_WORKSTATION,
      processPage: async () => ACTION_POTENTIAL_PAGE,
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

    // Decisions 47, 48: browser-only commands, run after the turn's speech; the screen state is left as it was.
    const before = session.getState("s1");
    const ended = await executeWorkspaceTool("end_session", {}, deps);
    expect(ended).toMatchObject({ ok: true, command: { type: "end_session" } });
    expect(JSON.stringify(ended.result)).toContain("short goodbye");
    // Haiku said goodbye, called end_session and said it again (2026-12-10).
    expect(JSON.stringify(ended.result)).toContain("If you already said goodbye, end this reply with no more words");
    const kept = await executeWorkspaceTool("keep_teaching", {}, deps);
    expect(kept).toMatchObject({ ok: true, command: { type: "keep_teaching" } });
    expect(JSON.stringify(kept.result)).toContain("next turn starts when your voice ends");
    expect(session.getState("s1")).toEqual(before);
    expect((await executeWorkspaceTool("keep_teaching", { now: true }, deps)).ok).toBe(false);

    // Decision 48: with a page to wait on, the call returns only once the voice caught up, and the lesson goes on in the same reply.
    const waitForVoice = vi.fn(async () => "voice_caught_up" as const);
    const waited = await executeWorkspaceTool("keep_teaching", {}, { ...deps, waitForVoice });
    expect(waitForVoice).toHaveBeenCalledTimes(1);
    expect(waited).toMatchObject({ ok: true });
    expect(waited).not.toHaveProperty("command");
    expect(JSON.stringify(waited.result)).toContain("Go on now in this same reply");
    // r4 eval: three put_elements calls before a word left 8.9 s of silence.
    expect(JSON.stringify(waited.result)).toContain("say one short spoken sentence about it before you build any box");
    expect(JSON.stringify(waited.result)).toContain("finishing");
    const behind = await executeWorkspaceTool("keep_teaching", {}, { ...deps, waitForVoice: async () => "still_speaking" as const });
    expect(JSON.stringify(behind.result)).toContain("still speaking");
    // Haiku answered "go on" with a recap of the slides so far and ended the reply (phase 7 eval).
    expect(JSON.stringify(waited.result)).toContain("No summary of what you covered");
    expect(JSON.stringify(behind.result)).toContain("No summary of what you covered");
    const gone = await executeWorkspaceTool("keep_teaching", {}, { ...deps, waitForVoice: async () => "workspace_disconnected" as const });
    expect(gone.ok).toBe(false);
    expect(JSON.stringify(gone.result)).toContain("End this reply");
    // The learner spoke or stopped the lesson while the call waited (review): the model stops, it is not told the screen is gone.
    const stopped = await executeWorkspaceTool("keep_teaching", {}, { ...deps, waitForVoice: async () => "cancelled" as const });
    expect(stopped.ok).toBe(false);
    expect(JSON.stringify(stopped.result)).toContain("the learner spoke or stopped the lesson");
    // A deck taught to its last slide does not go on by itself (Haiku deck eval, 2026-12-10): no wait, a word to close.
    await executeWorkspaceTool("show_page", { page: PHYSIOLOGY_WORKSTATION.pageCount }, deps);
    const lastWait = vi.fn(async () => "voice_caught_up" as const);
    const atEnd = await executeWorkspaceTool("keep_teaching", {}, { ...deps, waitForVoice: lastWait });
    expect(lastWait).not.toHaveBeenCalled();
    expect(atEnd.ok).toBe(true);
    expect(JSON.stringify(atEnd.result)).toContain("do not call keep_teaching again");
    await executeWorkspaceTool("show_page", { page: PHYSIOLOGY_WORKSTATION.pageCount - 1 }, deps);
    await executeWorkspaceTool("keep_teaching", {}, { ...deps, waitForVoice: lastWait });
    expect(lastWait).toHaveBeenCalledOnce();

    // Haiku broke off long replies with a spoken recap after 8-9 parts (phase 7 evals): the 6th part in a reply ends it,
    // through the page's own kept-going turn, and the last slide still closes the lesson instead.
    session.startReply("s1");
    const applyInReply = vi.fn(deps.applyCommand);
    const parts = {
      ...deps, applyCommand: applyInReply, waitForVoice: lastWait, countPartInReply: () => session.countPartInReply("s1"),
      endReply: () => session.endReply("s1"), hasReplyEnded: () => session.hasReplyEnded("s1"),
    };
    for (let part = 1; part < KEEP_TEACHING_PARTS_PER_REPLY; part++) expect((await executeWorkspaceTool("keep_teaching", {}, parts)).command).toBeUndefined();
    expect(lastWait).toHaveBeenCalledTimes(KEEP_TEACHING_PARTS_PER_REPLY);
    const full = await executeWorkspaceTool("keep_teaching", {}, parts);
    expect(lastWait).toHaveBeenCalledTimes(KEEP_TEACHING_PARTS_PER_REPLY);
    expect(full).toMatchObject({ ok: true, command: { type: "keep_teaching", endsReply: true } });
    expect(JSON.stringify(full.result)).toContain("End this reply now, with no more words and no more tool calls: no summary");
    // Told to stop, Haiku pointed at a box, called keep_teaching again and recapped (r4 eval): nothing more runs in this reply.
    const applied = applyInReply.mock.calls.length;
    for (const [tool, args] of [["control_element", { id: "s5_arch" }], ["keep_teaching", {}], ["put_elements", { elements: [] }]] as const) {
      const late = await executeWorkspaceTool(tool, args, parts);
      expect(late.ok).toBe(false);
      expect(JSON.stringify(late.result)).toContain("This reply has ended");
    }
    expect(applyInReply.mock.calls.length).toBe(applied);
    expect(lastWait).toHaveBeenCalledTimes(KEEP_TEACHING_PARTS_PER_REPLY);
    session.startReply("s1");
    expect(session.hasReplyEnded("s1")).toBe(false);
    expect((await executeWorkspaceTool("keep_teaching", {}, parts)).command).toBeUndefined();
    for (let part = 0; part < KEEP_TEACHING_PARTS_PER_REPLY; part++) session.countPartInReply("s1");
    await executeWorkspaceTool("show_page", { page: PHYSIOLOGY_WORKSTATION.pageCount }, deps);
    expect(JSON.stringify((await executeWorkspaceTool("keep_teaching", {}, parts)).result)).toContain("do not call keep_teaching again");

    const prompt = describeWorkspaceNow(PHYSIOLOGY_WORKSTATION, session.getState("s1")) + buildWorkspaceSystemPrompt();
    expect(prompt).toContain("streaming voice interface");
    expect(prompt).toContain("Physiology II");
  });
});

describe("describeBoard", () => {
  const box = (id: string, column: number, row: number, hidden = false) =>
    ({ id, kind: "text" as const, title: "", content: "x", cell: { column, row, columnSpan: 1, rowSpan: 1 }, ...(hidden ? { hidden: true } : {}) });

  it("gives the shape and a cell's size for the rows in use, ignoring hidden boxes", () => {
    const canvas = { grid: { columns: 2, rows: 3 }, elements: [box("a", 1, 1), box("b", 2, 1), box("old", 1, 3, true)] };
    expect(describeBoard({ width: 1212, height: 600 }, canvas))
      .toBe("Screen for boxes: 1212×600 px (wide, 2.0:1). One cell of this grid is about 600×600 px; boxes grow into empty cells beside them.");
  });

  it("says how many columns fit on an empty board, and names a tall screen", () => {
    expect(describeBoard({ width: 576, height: 900 }, { grid: { columns: 2, rows: 2 }, elements: [] }))
      .toBe("Screen for boxes: 576×900 px (tall, 1:1.6). Up to 3 columns fit side by side.");
  });

  it("warns that boxes stack when the grid has more columns than fit", () => {
    expect(describeBoard({ width: 600, height: 700 }, { grid: { columns: 4, rows: 1 }, elements: [box("a", 1, 1)] }))
      .toBe("Screen for boxes: 600×700 px (about square). Narrow: at most 3 columns fit side by side, so boxes stack and the screen scrolls.");
  });

  it("gives a phone one column, as the board does (two 180 px columns fit a 390 px phone and squeezed a widget unreadable)", () => {
    expect(describeBoard({ width: 390, height: 700 }, { grid: { columns: 2, rows: 1 }, elements: [box("a", 1, 1)] }))
      .toBe("Screen for boxes: 390×700 px (tall, 1:1.8). Narrow: one column, as on a phone, so boxes stack and the screen scrolls.");
  });

  it("gives each shown box's measured size instead of an equal-cell guess when the page measured them all", () => {
    const canvas = { grid: { columns: 2, rows: 1 }, elements: [box("slide", 1, 1), box("stages", 2, 1), box("old", 1, 2, true)] };
    const board = { width: 1440, height: 900, boxes: [{ id: "slide", width: 1000, height: 569 }, { id: "stages", width: 428, height: 900 }] };
    expect(describeBoard(board, canvas)).toBe("Screen for boxes: 1440×900 px (wide, 1.6:1). Boxes as laid out now: slide 1000×569, stages 428×900.");
  });

  it("falls back to the cell estimate when a shown box was built after the page measured", () => {
    const canvas = { grid: { columns: 2, rows: 1 }, elements: [box("slide", 1, 1), box("new", 2, 1)] };
    expect(describeBoard({ width: 1212, height: 600, boxes: [{ id: "slide", width: 800, height: 600 }] }, canvas)).toContain("One cell of this grid is about 600×600 px");
  });

  it("adds the measured sizes to the narrow-screen warning", () => {
    const canvas = { grid: { columns: 4, rows: 1 }, elements: [box("a", 1, 1)] };
    expect(describeBoard({ width: 400, height: 700, boxes: [{ id: "a", width: 384, height: 300 }] }, canvas)).toMatch(/scrolls\. Boxes as laid out now: a 384×300\.$/);
  });
});

describe("workspace geometry tools", () => {
  function geometryDeps(overrides: Partial<Parameters<typeof executeWorkspaceTool>[2]> = {}) {
    const session = new WorkspaceSessionStore();
    return {
      getActiveWorkstation: async () => PHYSIOLOGY_WORKSTATION,
      setWorkstationPage: vi.fn(async () => PHYSIOLOGY_WORKSTATION),
      processPage: vi.fn(async () => ACTION_POTENTIAL_PAGE),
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
    expect(result).toEqual({ ok: true, result: { status: "measured", clippedEdges: { top: true, bottom: false }, canvas: "Canvas: empty." } });
  });

  it("reports a clear error for get_workspace_state when no browser workspace can measure", async () => {
    const result = await executeWorkspaceTool("get_workspace_state", {}, geometryDeps());
    expect(result).toEqual({ ok: false, result: { error: "No connected workspace." } });
  });

  it("reads the page index from the requested page and refuses a page outside the document", async () => {
    const readPageIndex = vi.fn(async () => ({ pageCount: 25, pages: [], nextPage: null }));
    const deps = geometryDeps({ readPageIndex });
    expect(await executeWorkspaceTool("get_page_index", { startPage: 21 }, deps)).toMatchObject({ ok: true });
    expect(readPageIndex).toHaveBeenCalledWith(PHYSIOLOGY_WORKSTATION, 21);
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

  it("does not report a zoom the page still holds for the voice as measured (chunk 33)", async () => {
    // The page measures at once, before the held zoom ran, so its edges and mode are the old view's.
    const inspectScene = vi.fn(async () => ({ status: "measured", heldForVoice: true, mode: "fit", scroll: { y: 0, maxY: 0 }, clippedEdges: { top: false, bottom: false } }));
    const result = await executeWorkspaceTool("set_viewport", { mode: "fill", scroll: "bottom" }, geometryDeps({ inspectScene }));
    expect(result.ok).toBe(true);
    expect(result.result).toMatchObject({ mode: "fill", note: expect.stringContaining("when your voice gets there") });
    expect(result.result).not.toHaveProperty("actualMode");
    expect(result.result).not.toHaveProperty("clippedEdges");
  });

  it("does not report a board the page still holds for the voice as measured (review)", async () => {
    const inspectScene = vi.fn(async () => ({ status: "measured", heldForVoice: true, canvas: { columns: 1, rows: 1, elements: [] } }));
    const result = await executeWorkspaceTool("put_elements", { elements: [{ id: "lexer", kind: "text", content: "Tokens" }] }, geometryDeps({ inspectScene }));
    expect(result.ok).toBe(true);
    expect(result.result).toMatchObject({ note: expect.stringContaining("when your voice gets there") });
    expect(result.result).not.toHaveProperty("screen");
    expect(result.result).not.toHaveProperty("status");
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
      getActiveWorkstation: async () => PHYSIOLOGY_WORKSTATION, setWorkstationPage: vi.fn(), processPage: vi.fn(),
      readPageIndex: vi.fn(), getUiState: vi.fn(), applyCommand,
    } as never);
    expect(result).toEqual({ ok: false, result: { error } });
    expect(applyCommand).not.toHaveBeenCalled();
  });

  it("still accepts the real argument names", async () => {
    const readPageIndex = vi.fn(async () => ({ pages: [] }));
    const result = await executeWorkspaceTool("get_page_index", { startPage: 21 }, {
      getActiveWorkstation: async () => PHYSIOLOGY_WORKSTATION, setWorkstationPage: vi.fn(), processPage: vi.fn(), readPageIndex, getUiState: vi.fn(), applyCommand: vi.fn(),
    } as never);
    expect(result.ok).toBe(true);
    expect(readPageIndex).toHaveBeenCalledWith(PHYSIOLOGY_WORKSTATION, 21);
  });
});

describe("set_layout sizing and mascot", () => {
  function layoutDeps(inspectScene?: () => Promise<Record<string, unknown>>) {
    const session = new WorkspaceSessionStore();
    session.applyCommand("s1", { type: "set_layout", layout: "visual-left", size: "large", showText: true });
    return {
      getActiveWorkstation: async () => PHYSIOLOGY_WORKSTATION, setWorkstationPage: vi.fn(async () => PHYSIOLOGY_WORKSTATION), processPage: vi.fn(async () => ACTION_POTENTIAL_PAGE),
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

describe("describeToolsForGenericCaller", () => {
  it("gives a model that only has call_mcp_tool every tool of its turn with arguments and description, including the ui spec format", () => {
    const text = describeToolsForGenericCaller();
    for (const tool of WORKSPACE_TOOLS) expect(text).toContain(`- ${tool.name}(`);
    expect(text).toContain('{"$bindState":"/path"}');
    expect(text).toContain("A lab (slider, live page and live code)");
    expect(text).toContain("call_mcp_tool on synapse_workspace");
  });

  it("tells it to send lists and objects as JSON text, in an example that is itself valid JSON", () => {
    const text = describeToolsForGenericCaller();
    expect(text).toContain("Pass Arguments itself as a JSON object");
    const line = text.split("\n").find((row) => row.includes("one JSON string"))!;
    const example = JSON.parse(line.match(/(\{"elements": .*?\}\]"\})/)![1]) as { elements: string };
    expect(JSON.parse(example.elements.replace("...", "\"title\":\"t\""))).toEqual([{ id: "stack_demo", kind: "ui", title: "t" }]);
    expect(JSON.parse(JSON.parse(line.match(/(\{"set": .*?\})(?=\.)/)![1]).set)).toEqual({ "/step": 2 });
  });
});

describe("stringified and empty tool arguments (Antigravity / Gemini 4 Hydrogen regression)", () => {
  function makeToolDeps() {
    const session = new WorkspaceSessionStore();
    const setWorkstationPage = vi.fn(async (_id: string, page: number) => ({ ...PHYSIOLOGY_WORKSTATION, currentPage: page }));
    const applyCommand = vi.fn((cmd: Parameters<WorkspaceSessionStore["applyCommand"]>[1]) => session.applyCommand("s-str", cmd));
    return {
      setWorkstationPage,
      applyCommand,
      deps: {
        getActiveWorkstation: async () => PHYSIOLOGY_WORKSTATION,
        setWorkstationPage,
        processPage: async () => ACTION_POTENTIAL_PAGE,
        getUiState: () => session.getState("s-str"),
        applyCommand,
      },
    };
  }

  it("unpacks a JSON string passed as top-level rawArgs so show_page and put_elements succeed", async () => {
    const { deps, setWorkstationPage, applyCommand } = makeToolDeps();
    const shown = await executeWorkspaceTool("show_page", '{"page": 2}', deps);
    expect(shown.ok).toBe(true);
    expect(setWorkstationPage).toHaveBeenCalledWith(PHYSIOLOGY_WORKSTATION.id, 2);

    const put = await executeWorkspaceTool(
      "put_elements",
      JSON.stringify({ elements: JSON.stringify([{ id: "note", kind: "text", title: "Note", content: "Hello" }]) }),
      deps,
    );
    expect(put.ok).toBe(true);
    expect(applyCommand).toHaveBeenCalledWith(expect.objectContaining({ type: "set_canvas" }));
  });

  it("rejects malformed or non-object JSON strings passed as rawArgs with a clear error", async () => {
    const { deps } = makeToolDeps();
    const badJson = await executeWorkspaceTool("show_page", '{"page": ', deps);
    expect(badJson.ok).toBe(false);
    expect(String(badJson.result.error)).toMatch(/not valid JSON/i);

    const listJson = await executeWorkspaceTool("show_page", "[1, 2]", deps);
    expect(listJson.ok).toBe(false);
    expect(String(listJson.result.error)).toMatch(/must be a JSON object/i);
  });

  it("adds an empty-arguments hint when a required-arg tool fails on {}", async () => {
    const { deps } = makeToolDeps();
    const emptyShow = await executeWorkspaceTool("show_page", {}, deps);
    expect(emptyShow.ok).toBe(false);
    expect(String(emptyShow.result.error)).toMatch(/received \{\}/);
    expect(String(emptyShow.result.error)).toMatch(/never as a quoted string/i);
  });
});

describe("cutForModel", () => {
  it("returns text within the limit unchanged", () => {
    expect(cutForModel("short", 10)).toBe("short");
    expect(cutForModel("", 0)).toBe("");
  });

  it("marks a cut with how many characters were left out, so the model never takes part of a page for the whole (harness audit)", () => {
    expect(cutForModel("abcdefghij", 4)).toBe("abcd [… 6 more characters cut]");
    expect(cutForModel("abcdefghij", 4, "perceive_page reads the whole page")).toBe(
      "abcd [… 6 more characters cut; perceive_page reads the whole page]",
    );
  });
});
