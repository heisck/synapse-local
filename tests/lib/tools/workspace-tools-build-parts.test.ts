import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import { type PartPlan, type ToolRole, type WorkspaceUiCommand, describeToolsForGenericCaller, executeWorkspaceTool, toolAllowedForRole } from "@/lib/tools/workspace-tools";
import { ACTION_POTENTIAL_PAGE } from "../../support/workspace-fixtures";

describe("build_parts and show_part: the voice plans, the builder builds (phase 8 decision 11)", () => {
  const part = (id: string, shows = `the ${id} stage as three labelled boxes`) => ({ id, title: id, shows });
  // A part nobody builds stops the wait at once; a test that has the builder arrive mid-wait lifts the cap.
  let waitCapMs = 30;
  beforeEach(() => {
    waitCapMs = 30;
  });
  function roleDeps(session: WorkspaceSessionStore, role?: ToolRole) {
    return {
      role,
      getActiveWorkstation: async () => null,
      setWorkstationPage: async () => null,
      processPage: async () => ACTION_POTENTIAL_PAGE,
      getUiState: () => session.getState("s1"),
      applyCommand: (cmd: WorkspaceUiCommand) => session.applyCommand("s1", cmd, role),
      planParts: (parts: PartPlan[]) => session.planParts("s1", parts),
      plannedParts: () => session.plannedParts("s1"),
      unshownParts: () => session.unshownParts("s1"),
      markPartShown: (id: string) => session.markPartShown("s1", id),
      markPartsBuilt: (ids: readonly string[]) => session.markPartsBuilt("s1", ids),
      waitForPartBuilt: (id: string, timeoutMs: number) => session.waitForPartBuilt("s1", id, Math.min(timeoutMs, waitCapMs)),
      endReply: () => session.endReply("s1"),
      hasReplyEnded: () => session.hasReplyEnded("s1"),
    };
  }

  it("refuses box writing to the voice, the lesson tools to the builder and parts to a turn with no role, each saying what to do", async () => {
    const session = new WorkspaceSessionStore();
    const voicePut = await executeWorkspaceTool("put_elements", { elements: [{ id: "a", content: "x" }] }, roleDeps(session, "voice"));
    expect(voicePut).toMatchObject({ ok: false });
    expect(String(voicePut.result.error)).toContain("build_parts");
    for (const tool of ["show_page", "keep_teaching", "control_element", "build_parts"]) {
      expect((await executeWorkspaceTool(tool, {}, roleDeps(session, "builder"))).result.error).toContain("not one of your tools");
    }
    expect(String((await executeWorkspaceTool("build_parts", { parts: [part("a")] }, roleDeps(session))).result.error)).toContain("put_elements");
  });

  it("plans parts, sends the page a build command, and tells the voice to talk before the first part", async () => {
    const session = new WorkspaceSessionStore();
    const out = await executeWorkspaceTool("build_parts", { parts: [part("lexer"), part("parser")] }, roleDeps(session, "voice"));
    expect(out.ok).toBe(true);
    expect(out.command).toEqual({ type: "build_parts", parts: [part("lexer"), part("parser")] });
    expect(out.result.next).toContain('show_part {"id": "lexer"}');
    expect(session.plannedParts("s1").map((p) => p.id)).toEqual(["lexer", "parser"]);
  });

  it("accepts a brief a little over the advised length: a model cannot count characters (p6h: 652 against 600)", async () => {
    const session = new WorkspaceSessionStore();
    const out = await executeWorkspaceTool("build_parts", { parts: [{ id: "flow", title: "Flow", shows: "x".repeat(652) }] }, roleDeps(session, "voice"));
    expect(out.ok).toBe(true);
    expect(session.plannedParts("s1").map((p) => p.id)).toEqual(["flow"]);
  });

  it.each([
    [[], "at least one"],
    [Array.from({ length: 7 }, (_, i) => part(`p${i}`)), "At most 6"],
    [[part("bad id")], "letters, digits"],
    [[part("a"), part("a")], "used twice"],
    [[{ id: "a", title: "A", shows: " " }], "needs shows: what its box shows, 1 to 1200 characters; got empty text"],
    [[{ id: "a", title: "A" }], "got nothing (the field is missing)"],
    [[{ id: "a", title: "A", shows: "x".repeat(1201) }], "got 1201 characters"],
    [[{ id: "a", title: "A", shows: ["x"] }], "got a list, not text"],
    [[{ id: "a", title: "", shows: "x" }], "needs a title of 1 to 80 characters; got empty text"],
  ])("refuses a bad plan with a clear error (%#)", async (parts, error) => {
    const out = await executeWorkspaceTool("build_parts", { parts }, roleDeps(new WorkspaceSessionStore(), "voice"));
    expect(out.ok).toBe(false);
    expect(String(out.result.error)).toContain(error);
  });

  it("logs the shape of a refused plan (field names and lengths) without the lesson text", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await executeWorkspaceTool("build_parts", { parts: [{ id: "a", title: "Secret title", description: "a long plan" }] }, roleDeps(new WorkspaceSessionStore(), "voice"));
    const call = warn.mock.calls.find(([prefix]) => prefix === "[Parts] build_parts refused");
    expect(call?.[1]).toMatchObject({ given: '[{"id":1,"title":12,"description":11}]' });
    expect(JSON.stringify(call)).not.toContain("Secret title");
    warn.mockRestore();
  });

  it("tells the voice only scene 1 of a demonstration and how to move its scenes on (p4g, 2026-12-12)", async () => {
    const session = new WorkspaceSessionStore();
    await executeWorkspaceTool("build_parts", { parts: [part("stages")] }, roleDeps(session, "voice"));
    const content = '<div data-scene="1">1. Scanner</div><div data-scene="2">2. Parser</div><div data-scene="3">3. Semantic analysis</div>';
    await executeWorkspaceTool("put_elements", { elements: [{ id: "stages", kind: "widget", title: "Stages", content }] }, roleDeps(session, "builder"));
    const shown = await executeWorkspaceTool("show_part", { id: "stages" }, roleDeps(session, "voice"));
    expect(shown.result.onScreen).toBe("scene 1 of 3: 1. Scanner");
    expect(shown.result.commands).toEqual(["scene"]);
    expect(String(shown.result.scenes)).toContain('command "scene" and args {"n": 2}');
  });

  it("shows a built part once, telling the voice what the box really says, and lists the parts left when the id is wrong", async () => {
    const session = new WorkspaceSessionStore();
    await executeWorkspaceTool("build_parts", { parts: [part("lexer"), part("parser")] }, roleDeps(session, "voice"));
    await executeWorkspaceTool("put_elements", { elements: [{ id: "lexer", kind: "text", title: "Lexer", content: "Splits code into tokens" }] }, roleDeps(session, "builder"));
    const shown = await executeWorkspaceTool("show_part", { id: "lexer" }, roleDeps(session, "voice"));
    expect(shown).toMatchObject({ ok: true, command: { type: "show_part", id: "lexer" } });
    expect(shown.result.onScreen).toContain("Splits code into tokens");
    const wrong = await executeWorkspaceTool("show_part", { id: "lexr" }, roleDeps(session, "voice"));
    expect(wrong.ok).toBe(false);
    expect(String(wrong.result.error)).toContain("Parts still to show: parser");
  });

  it("answers a second show_part of the same part calmly, with no second show and no 'plan it first' (p11h: Haiku planned it again)", async () => {
    const session = new WorkspaceSessionStore();
    await executeWorkspaceTool("build_parts", { parts: [part("lexer"), part("parser")] }, roleDeps(session, "voice"));
    await executeWorkspaceTool("put_elements", { elements: [{ id: "lexer", kind: "text", content: "Tokens" }] }, roleDeps(session, "builder"));
    await executeWorkspaceTool("show_part", { id: "lexer" }, roleDeps(session, "voice"));
    const again = await executeWorkspaceTool("show_part", { id: "lexer" }, roleDeps(session, "voice"));
    expect(again.ok).toBe(true);
    expect(again.command).toBeUndefined();
    expect(String(again.result.held)).toContain("never plan it again");
    expect(session.unshownParts("s1").map((p) => p.id)).toEqual(["parser"]);
  });

  it("answers two show_part calls for one part made together calmly, with one show (parallel tool calls)", async () => {
    const session = new WorkspaceSessionStore();
    const shows: string[] = [];
    session.subscribe("s1", (cmd) => { if (cmd.type === "show_part") shows.push(cmd.id); });
    await executeWorkspaceTool("build_parts", { parts: [part("lexer")] }, roleDeps(session, "voice"));
    const first = executeWorkspaceTool("show_part", { id: "lexer" }, roleDeps(session, "voice"));
    const second = executeWorkspaceTool("show_part", { id: "lexer" }, roleDeps(session, "voice"));
    await executeWorkspaceTool("put_elements", { elements: [{ id: "lexer", kind: "text", content: "Tokens" }] }, roleDeps(session, "builder"));
    const answers = await Promise.all([first, second]);
    expect(answers.map((answer) => answer.ok)).toEqual([true, true]);
    expect(answers.filter((answer) => String(answer.result.held ?? "").includes("never plan it again"))).toHaveLength(1);
    expect(shows).toEqual(["lexer"]);
  });

  it("keeps the plan for the page's next lesson reply, so a part still being built lands and can be shown (p11h)", async () => {
    const session = new WorkspaceSessionStore();
    await executeWorkspaceTool("build_parts", { parts: [part("lexer"), part("parser")] }, roleDeps(session, "voice"));
    await executeWorkspaceTool("show_part", { id: "lexer" }, roleDeps(session, "voice")).catch(() => undefined);
    session.startReply("s1", { keepPlan: true });
    const built = await executeWorkspaceTool("put_elements", { elements: [{ id: "parser", kind: "text", content: "Tree" }] }, roleDeps(session, "builder"));
    expect(built.ok).toBe(true);
    const shown = await executeWorkspaceTool("show_part", { id: "parser" }, roleDeps(session, "voice"));
    expect(shown).toMatchObject({ ok: true, command: { type: "show_part", id: "parser" } });
    // A new learner turn drops it: the builder's late box is then outside the plan.
    session.startReply("s1");
    const late = await executeWorkspaceTool("put_elements", { elements: [{ id: "parser", kind: "text", content: "Tree" }] }, roleDeps(session, "builder"));
    expect(late.ok).toBe(false);
  });

  it("makes the voice's show_part wait until the builder has built that part, so the builder's board reaches the page first", async () => {
    const session = new WorkspaceSessionStore();
    const order: string[] = [];
    session.subscribe("s1", (cmd) => order.push(cmd.type));
    await executeWorkspaceTool("build_parts", { parts: [part("lexer")] }, roleDeps(session, "voice"));
    waitCapMs = 60_000;
    let done = false;
    const showing = executeWorkspaceTool("show_part", { id: "lexer" }, roleDeps(session, "voice")).then((out) => { done = true; return out; });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(done).toBe(false);
    await executeWorkspaceTool("put_elements", { elements: [{ id: "lexer", kind: "text", content: "Tokens" }] }, roleDeps(session, "builder"));
    const shown = await showing;
    expect(shown.ok).toBe(true);
    expect(order.slice(-2)).toEqual(["set_canvas", "show_part"]);
  });

  it("lets the voice talk on when the builder is too slow, saying the part is not built yet, and shows it once", async () => {
    const session = new WorkspaceSessionStore();
    await executeWorkspaceTool("build_parts", { parts: [part("lexer")] }, roleDeps(session, "voice"));
    const shown = await executeWorkspaceTool("show_part", { id: "lexer" }, roleDeps(session, "voice"));
    expect(shown).toMatchObject({ ok: true, command: { type: "show_part", id: "lexer" } });
    expect(shown.result.held).toContain("not built yet");
    expect(shown.result).not.toHaveProperty("onScreen");
    expect(session.unshownParts("s1")).toEqual([]);
  });

  it("lets the voice talk on as soon as its page says the speech is running out, long before the wait cap", async () => {
    // With no cap to hit, only the page's signal can end the wait: the test finishing proves it did.
    waitCapMs = 60_000;
    const session = new WorkspaceSessionStore();
    session.subscribe("s1", (cmd) => {
      if (cmd.type === "part_waiting") queueMicrotask(() => session.receiveScene(cmd.requestId, { status: "voice_needs_words" }));
    });
    await executeWorkspaceTool("build_parts", { parts: [part("lexer")] }, roleDeps(session, "voice"));
    const shown = await executeWorkspaceTool("show_part", { id: "lexer" }, roleDeps(session, "voice"));
    expect(shown).toMatchObject({ ok: true, command: { type: "show_part", id: "lexer" } });
    expect(shown.result.held).toContain("not built yet");
    expect(session.unshownParts("s1")).toEqual([]);
  });

  it("drops a waiting show_part when a new reply begins, with an error the voice can act on", async () => {
    const session = new WorkspaceSessionStore();
    await executeWorkspaceTool("build_parts", { parts: [part("lexer")] }, roleDeps(session, "voice"));
    const showing = executeWorkspaceTool("show_part", { id: "lexer" }, roleDeps(session, "voice"));
    session.startReply("s1");
    const out = await showing;
    expect(out.ok).toBe(false);
    expect(String(out.result.error)).toContain("dropped before it was built");
  });

  it("lets the builder write only planned parts, even one the voice already showed, and keeps it working after the voice's reply ended", async () => {
    const session = new WorkspaceSessionStore();
    await executeWorkspaceTool("build_parts", { parts: [part("lexer")] }, roleDeps(session, "voice"));
    await executeWorkspaceTool("show_part", { id: "lexer" }, roleDeps(session, "voice"));
    session.endReply("s1");
    const stray = await executeWorkspaceTool("put_elements", { elements: [{ id: "notes", content: "x" }] }, roleDeps(session, "builder"));
    expect(String(stray.result.error)).toContain("Not planned: notes. Parts to build: lexer");
    const built = await executeWorkspaceTool("put_elements", { elements: [{ id: "lexer", kind: "text", content: "Tokens" }] }, roleDeps(session, "builder"));
    expect(built.ok).toBe(true);
    expect(session.getState("s1").canvas?.elements.map((e) => e.id)).toContain("lexer");
  });

  it("clears the screen when the voice plans, keeping the slide, the boxes it keeps and planned ids already up (decision 11)", async () => {
    const session = new WorkspaceSessionStore();
    const box = (id: string, kind: "slide" | "text", column: number, row: number) => ({ id, kind, title: id, content: kind === "text" ? id : "", cell: { column, row, columnSpan: 1, rowSpan: 1 } });
    session.applyCommand("s1", { type: "set_canvas", canvas: { grid: { columns: 2, rows: 2 }, elements: [box("slide", "slide", 0, 0), box("story", "text", 1, 0), box("old_table", "text", 0, 1), box("working", "text", 1, 1)] } });
    const planned = await executeWorkspaceTool("build_parts", { parts: [part("working"), part("tree")], keep: ["story", "gone"] }, roleDeps(session, "voice"));
    expect(planned).toMatchObject({ ok: true, result: { hidden: ["old_table"], note: "Not on screen, so nothing to keep: gone." } });
    const shown = session.getState("s1").canvas!.elements.filter((element) => !element.hidden).map((element) => element.id);
    expect(shown.sort()).toEqual(["slide", "story", "working"]);
  });

  it("hides nothing when every box is kept, and refuses a keep that is not a list of ids", async () => {
    const session = new WorkspaceSessionStore();
    await executeWorkspaceTool("put_elements", { elements: [{ id: "story", content: "plates" }] }, roleDeps(session));
    const before = session.getState("s1").canvas;
    const planned = await executeWorkspaceTool("build_parts", { parts: [part("tree")], keep: ["story"] }, roleDeps(session, "voice"));
    expect(planned.result).not.toHaveProperty("hidden");
    expect(session.getState("s1").canvas).toEqual(before);
    const bad = await executeWorkspaceTool("build_parts", { parts: [part("tree2")], keep: 5 }, roleDeps(session, "voice"));
    expect(bad).toMatchObject({ ok: false, result: { error: expect.stringContaining("keep must be a list") } });
  });

  it("lists only the role's tools to a generic caller (Antigravity)", () => {
    const listed = (role?: ToolRole) => describeToolsForGenericCaller(role).split("\n").filter((line) => line.startsWith("- ")).map((line) => line.slice(2).split("(")[0]);
    expect(listed("builder").sort()).toEqual(["find_images", "find_videos", "get_page_index", "get_workspace_state", "perceive_page", "put_elements"]);
    expect(listed("voice")).toContain("show_part");
    expect(listed("voice")).not.toContain("put_elements");
    expect(listed()).not.toContain("build_parts");
  });

  describe("show_earlier_boxes: an earlier box comes back as it was (owner's screencast, 2026-12-12)", () => {
    function boardWithEarlierBox(session: WorkspaceSessionStore) {
      const box = (id: string, title: string, hidden: boolean) => ({ id, kind: "text" as const, title, content: `${title} as the learner first saw it`, cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 }, hidden });
      session.applyCommand("s1", { type: "set_canvas", canvas: { grid: { columns: 2, rows: 2 }, elements: [box("debit_left", "Debit is left", true), box("shelves", "Credit shelves", false)] } }, "builder");
    }

    it("shows a hidden box again with its own words, hides the one on screen, and starts no build", async () => {
      const session = new WorkspaceSessionStore();
      boardWithEarlierBox(session);
      const sent: string[] = [];
      session.subscribe("s1", (cmd) => sent.push(cmd.type));
      const out = await executeWorkspaceTool("show_earlier_boxes", { ids: ["debit_left"] }, roleDeps(session, "voice"));
      expect(out.ok).toBe(true);
      expect(sent).toEqual(["set_canvas"]);
      const shown = session.getState("s1").canvas!.elements;
      expect(shown.find((e) => e.id === "debit_left")).toMatchObject({ content: "Debit is left as the learner first saw it" });
      expect(shown.find((e) => e.id === "debit_left")?.hidden).toBeFalsy();
      expect(shown.find((e) => e.id === "shelves")?.hidden).toBe(true);
      expect(String(out.result.onScreen)).toContain("Debit is left as the learner first saw it");
      expect(out.result.hidden).toEqual(["shelves"]);
    });

    it("keeps a box on screen beside it when asked", async () => {
      const session = new WorkspaceSessionStore();
      boardWithEarlierBox(session);
      await executeWorkspaceTool("show_earlier_boxes", { ids: ["debit_left"], keep: ["shelves"] }, roleDeps(session, "voice"));
      expect(session.getState("s1").canvas!.elements.every((e) => !e.hidden)).toBe(true);
    });

    it("refuses an id that is not on the board, naming the hidden boxes it can bring back and changing nothing", async () => {
      const session = new WorkspaceSessionStore();
      boardWithEarlierBox(session);
      const before = session.getState("s1").canvas;
      const out = await executeWorkspaceTool("show_earlier_boxes", { ids: ["debit_lft"] }, roleDeps(session, "voice"));
      expect(out.ok).toBe(false);
      expect(String(out.result.error)).toContain("debit_lft");
      expect(String(out.result.error)).toContain("bring back: debit_left");
      expect(session.getState("s1").canvas).toBe(before);
    });

    it("refuses an empty or oversized list of ids", async () => {
      const session = new WorkspaceSessionStore();
      for (const ids of [[], "debit_left", ["a", "b", "c", "d", "e"]]) {
        expect((await executeWorkspaceTool("show_earlier_boxes", { ids }, roleDeps(session, "voice"))).ok).toBe(false);
      }
    });

    it("is the voice's alone: the builder and a single model bring boxes back with put_elements", () => {
      expect(toolAllowedForRole("show_earlier_boxes", "voice")).toBe(true);
      expect(toolAllowedForRole("show_earlier_boxes", "builder")).toBe(false);
      expect(toolAllowedForRole("show_earlier_boxes", undefined)).toBe(false);
    });
  });
});
