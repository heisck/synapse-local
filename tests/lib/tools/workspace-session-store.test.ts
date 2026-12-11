import { afterEach, describe, expect, it, vi } from "vitest";
import { getSharedWorkspaceSessionStore, MEASUREMENT_TIMEOUT_MS, VOICE_WAIT_TIMEOUT_MS, WorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import type { WorkspaceUiCommand } from "@/lib/tools/workspace-tools";
import { EMPTY_CANVAS } from "@/lib/workspace/canvas-state";

describe("WorkspaceSessionStore", () => {
  it("notifies active subscribers on UI commands and stops after unsubscribe", () => {
    const store = new WorkspaceSessionStore();
    const received: WorkspaceUiCommand[] = [];
    const unsub = store.subscribe("turn-1", (cmd) => received.push(cmd));

    store.applyCommand("turn-1", { type: "show_page", page: 4, workstationId: "ws-1" });
    store.applyCommand("turn-1", { type: "set_layout", layout: "visual-right", size: "large", showText: true });
    unsub();
    store.applyCommand("turn-1", { type: "hide_page" });

    expect(received).toHaveLength(2);
    expect(received[0].type).toBe("show_page");
    expect(received[1].type).toBe("set_layout");
  });
});

describe("WorkspaceSessionStore scene measurement", () => {
  afterEach(() => vi.useRealTimers());

  it("answers disconnected straight away when no browser is listening", async () => {
    expect(await new WorkspaceSessionStore().inspectScene("nobody")).toEqual({ status: "workspace_disconnected" });
  });

  it("asks the listening browser to measure and resolves with the scene it posts back once", async () => {
    const store = new WorkspaceSessionStore();
    const asked: WorkspaceUiCommand[] = [];
    store.subscribe("tab-1", (cmd) => asked.push(cmd));
    const pending = store.inspectScene("tab-1", "heading_1");
    const request = asked[0] as Extract<WorkspaceUiCommand, { type: "inspect_scene" }>;
    expect(request).toMatchObject({ type: "inspect_scene", targetId: "heading_1" });
    expect(store.receiveScene(request.requestId, { status: "measured" })).toBe(true);
    expect(await pending).toEqual({ status: "measured" });
    expect(store.receiveScene(request.requestId, { status: "measured" })).toBe(false);
  });

  it("keeps the commands each widget registered, for that widget's code only, and not from a board held for the voice", async () => {
    const store = new WorkspaceSessionStore();
    const asked: WorkspaceUiCommand[] = [];
    store.subscribe("tab-1", (cmd) => asked.push(cmd));
    const widget = (content: string) => ({ id: "demo", kind: "widget" as const, title: "", content, cell: { column: 1, row: 1, columnSpan: 1, rowSpan: 1 } });
    const ui = { id: "quiz", kind: "ui" as const, title: "", content: "", cell: { column: 2, row: 1, columnSpan: 1, rowSpan: 1 } };
    store.applyCommand("tab-1", { type: "set_canvas", canvas: { grid: { columns: 2, rows: 1 }, elements: [widget("<div data-scene=\"1\">a</div>"), ui] } });
    const measure = async (scene: Record<string, unknown>) => {
      const pending = store.inspectScene("tab-1");
      store.receiveScene((asked.at(-1) as Extract<WorkspaceUiCommand, { type: "inspect_scene" }>).requestId, scene);
      await pending;
    };
    expect(store.widgetCommandsFor("tab-1", "demo")).toBeUndefined();
    await measure({ status: "measured", canvas: { elements: [{ id: "demo", widget: { commands: ["scene"] } }, { id: "quiz", widget: { commands: ["x"] } }] } });
    expect(store.widgetCommandsFor("tab-1", "demo")).toEqual(["scene"]);
    expect(store.widgetCommandsFor("tab-1", "quiz")).toBeUndefined();
    // New code for the same box: the old list no longer applies until the page measures it again.
    store.applyCommand("tab-1", { type: "set_canvas", canvas: { grid: { columns: 2, rows: 1 }, elements: [widget("<script>synapse.on('top', () => {})</script>"), ui] } });
    expect(store.widgetCommandsFor("tab-1", "demo")).toBeUndefined();
    // The page measured the board before the change (held for the voice): its commands belong to the old code.
    await measure({ status: "measured", heldForVoice: true, canvas: { elements: [{ id: "demo", widget: { commands: ["scene"] } }] } });
    expect(store.widgetCommandsFor("tab-1", "demo")).toBeUndefined();
    await measure({ status: "measured", canvas: { elements: [{ id: "demo", widget: { commands: ["top"] } }] } });
    expect(store.widgetCommandsFor("tab-1", "demo")).toEqual(["top"]);
    expect(store.widgetCommandsFor("tab-2", "demo")).toBeUndefined();
  });

  it("refuses a scene for an unknown request and times out when the browser never answers", async () => {
    vi.useFakeTimers();
    const store = new WorkspaceSessionStore();
    store.subscribe("tab-1", () => {});
    expect(store.receiveScene("made-up", { status: "measured" })).toBe(false);
    const pending = store.inspectScene("tab-1");
    await vi.advanceTimersByTimeAsync(MEASUREMENT_TIMEOUT_MS);
    expect(await pending).toEqual({ status: "measurement_timeout" });
  });
});

describe("WorkspaceSessionStore waiting for the voice (decision 48)", () => {
  afterEach(() => vi.useRealTimers());

  it("answers disconnected straight away when no browser is listening", async () => {
    expect(await new WorkspaceSessionStore().waitForVoice("nobody")).toBe("workspace_disconnected");
  });

  it("sends keep_teaching with a request id and resolves once the browser says the voice caught up", async () => {
    const store = new WorkspaceSessionStore();
    const sent: WorkspaceUiCommand[] = [];
    store.subscribe("tab-1", (cmd) => sent.push(cmd));
    let settled = false;
    const pending = store.waitForVoice("tab-1").then((status) => { settled = true; return status; });
    const request = sent[0] as Extract<WorkspaceUiCommand, { type: "keep_teaching" }>;
    expect(request).toMatchObject({ type: "keep_teaching", requestId: expect.any(String) });
    await Promise.resolve();
    expect(settled).toBe(false);
    expect(store.receiveScene(request.requestId!, { status: "voice_caught_up" })).toBe(true);
    expect(await pending).toBe("voice_caught_up");
    expect(store.receiveScene(request.requestId!, { status: "voice_caught_up" })).toBe(false);
  });

  it("resolves cancelled when the page says the turn was interrupted, so the model is not told to go on (review)", async () => {
    const store = new WorkspaceSessionStore();
    const sent: WorkspaceUiCommand[] = [];
    store.subscribe("tab-1", (cmd) => sent.push(cmd));
    const pending = store.waitForVoice("tab-1");
    const request = sent[0] as Extract<WorkspaceUiCommand, { type: "keep_teaching" }>;
    expect(store.receiveScene(request.requestId!, { status: "interrupted" })).toBe(true);
    expect(await pending).toBe("cancelled");
  });

  it("gives up with still_speaking after the limit, under the page's turn deadline", async () => {
    vi.useFakeTimers();
    const store = new WorkspaceSessionStore();
    store.subscribe("tab-1", () => {});
    const pending = store.waitForVoice("tab-1");
    await vi.advanceTimersByTimeAsync(VOICE_WAIT_TIMEOUT_MS);
    expect(await pending).toBe("still_speaking");
    expect(VOICE_WAIT_TIMEOUT_MS).toBeLessThan(120_000);
  });

  it("stops waiting when the tool call is aborted, before or during the wait", async () => {
    const store = new WorkspaceSessionStore();
    const sent: WorkspaceUiCommand[] = [];
    store.subscribe("tab-1", (cmd) => sent.push(cmd));
    expect(await store.waitForVoice("tab-1", AbortSignal.abort())).toBe("cancelled");
    expect(sent).toHaveLength(0);
    const abort = new AbortController();
    const pending = store.waitForVoice("tab-1", abort.signal);
    abort.abort();
    expect(await pending).toBe("cancelled");
    const request = sent[0] as Extract<WorkspaceUiCommand, { type: "keep_teaching" }>;
    expect(store.receiveScene(request.requestId!, { status: "voice_caught_up" })).toBe(false);
  });
});

describe("WorkspaceSessionStore screen changes", () => {
  it("counts each screen change per session, but not a scene measurement, and forgets the count with the session", () => {
    const store = new WorkspaceSessionStore();
    expect(store.countScreenChanges("a")).toBe(0);
    store.applyCommand("a", { type: "show_page", page: 2, workstationId: "ws-1" });
    store.applyCommand("a", { type: "inspect_scene", requestId: "r" } as never);
    store.applyCommand("b", { type: "hide_page" });
    expect(store.countScreenChanges("a")).toBe(1);
    expect(store.countScreenChanges("b")).toBe(1);
    store.deleteSession("a");
    expect(store.countScreenChanges("a")).toBe(0);
  });
  it("moves a shared store left by an older copy of the class (a dev hot reload) onto this class, keeping its sessions and listeners", () => {
    const g = globalThis as Record<string, unknown>;
    const key = "__synapseLocalWorkspaceSessionStore__";
    const saved = g[key];
    vi.spyOn(console, "info").mockImplementation(() => {});
    try {
      const old = new WorkspaceSessionStore();
      old.applyCommand("a", { type: "show_page", page: 3, workstationId: "ws-1" });
      const heard: unknown[] = [];
      old.subscribe("a", (command) => heard.push(command));
      // What an older class's instance looks like to the reloaded module: same fields, older prototype.
      g[key] = Object.setPrototypeOf({ ...old }, { constructor: function OldStore() {} });
      const store = getSharedWorkspaceSessionStore();
      expect(store).toBeInstanceOf(WorkspaceSessionStore);
      expect(store.getState("a").page).toBe(3);
      store.applyCommand("a", { type: "hide_page" });
      expect(heard).toEqual([{ type: "hide_page" }]);
      expect(store.countScreenChanges("a")).toBe(2);
      expect(getSharedWorkspaceSessionStore()).toBe(store);
    } finally {
      g[key] = saved;
      vi.restoreAllMocks();
    }
  });
});

describe("WorkspaceSessionStore: what counts as a new screen, and one reply's parts (phase 7 review)", () => {
  it("counts words from the last change the learner can see, not from a point or a page turned out of sight", () => {
    const store = new WorkspaceSessionStore();
    store.noteSpokenText("s", 10);
    store.applyCommand("s", { type: "show_page", page: 2, workstationId: "ws-1" });
    store.noteSpokenText("s", 30);
    expect(store.charsSpokenSinceScreenChange("s")).toBe(30);
    store.applyCommand("s", { type: "control_element", id: "box", point: true } as WorkspaceUiCommand);
    store.applyCommand("s", { type: "show_page", page: 3, workstationId: "ws-1", keepHidden: true });
    expect(store.charsSpokenSinceScreenChange("s")).toBe(30);
  });

  it("answers an unexplained change at once only once per change", () => {
    const store = new WorkspaceSessionStore();
    expect(store.claimUnspokenChangeAnswer("s")).toBe(false);
    store.applyCommand("s", { type: "show_page", page: 2, workstationId: "ws-1" });
    expect(store.claimUnspokenChangeAnswer("s")).toBe(true);
    expect(store.claimUnspokenChangeAnswer("s")).toBe(false);
    store.applyCommand("s", { type: "show_page", page: 3, workstationId: "ws-1", keepHidden: true });
    expect(store.claimUnspokenChangeAnswer("s")).toBe(false);
    store.applyCommand("s", { type: "show_page", page: 4, workstationId: "ws-1" });
    expect(store.claimUnspokenChangeAnswer("s")).toBe(false);
  });

  it("never answers at once twice without a counted part between, so a model that ignores the answer still waits (p3h eval)", () => {
    const store = new WorkspaceSessionStore();
    store.applyCommand("s", { type: "show_page", page: 2, workstationId: "ws-1" });
    expect(store.claimUnspokenChangeAnswer("s")).toBe(true);
    store.applyCommand("s", { type: "show_page", page: 3, workstationId: "ws-1" });
    expect(store.claimUnspokenChangeAnswer("s")).toBe(false);
    store.countPartInReply("s");
    store.applyCommand("s", { type: "show_page", page: 4, workstationId: "ws-1" });
    expect(store.claimUnspokenChangeAnswer("s")).toBe(true);
    // A new reply starts clean, and sessions stay apart.
    store.applyCommand("other", { type: "show_page", page: 2, workstationId: "ws-1" });
    expect(store.claimUnspokenChangeAnswer("other")).toBe(true);
    store.startReply("s");
    store.applyCommand("s", { type: "show_page", page: 5, workstationId: "ws-1" });
    expect(store.claimUnspokenChangeAnswer("s")).toBe(true);
  });

  it("starts each reply with no parts and not ended, and keeps sessions apart", () => {
    const store = new WorkspaceSessionStore();
    store.countPartInReply("s");
    store.countPartInReply("s");
    store.endReply("s");
    expect(store.hasReplyEnded("s")).toBe(true);
    expect(store.hasReplyEnded("other")).toBe(false);
    expect(store.countPartInReply("other")).toBe(1);
    store.startReply("s");
    expect(store.hasReplyEnded("s")).toBe(false);
    expect(store.countPartInReply("s")).toBe(1);
  });
});

describe("WorkspaceSessionStore with a voice and a builder on one session (phase 8 decision 11)", () => {
  it("sends each command once, over the stream of the model that made it, and over any stream when that one is gone", async () => {
    const store = new WorkspaceSessionStore();
    const voice: string[] = [], builder: string[] = [];
    store.subscribe("s", (cmd) => voice.push(cmd.type));
    const stopBuilder = store.subscribe("s", (cmd) => builder.push(cmd.type), "builder");
    store.applyCommand("s", { type: "set_canvas", canvas: EMPTY_CANVAS }, "builder");
    store.applyCommand("s", { type: "show_part", id: "lexer" }, "voice");
    void store.inspectScene("s", undefined, "builder");
    expect(builder).toEqual(["set_canvas", "inspect_scene"]);
    expect(voice).toEqual(["show_part"]);
    stopBuilder();
    store.applyCommand("s", { type: "set_canvas", canvas: EMPTY_CANVAS }, "builder");
    expect(voice).toEqual(["show_part", "set_canvas"]);
  });

  it("counts the voice's show_part as the screen change, not the builder's unseen box or the plan", () => {
    const store = new WorkspaceSessionStore();
    store.noteSpokenText("s", 10);
    store.applyCommand("s", { type: "build_parts", parts: [{ id: "lexer", title: "Lexer", shows: "Tokens" }] }, "voice");
    store.applyCommand("s", { type: "set_canvas", canvas: EMPTY_CANVAS }, "builder");
    expect(store.countScreenChanges("s")).toBe(0);
    expect(store.charsSpokenSinceScreenChange("s")).toBe(Infinity);
    store.applyCommand("s", { type: "show_part", id: "lexer" }, "voice");
    expect(store.countScreenChanges("s")).toBe(1);
    expect(store.charsSpokenSinceScreenChange("s")).toBe(0);
  });

  it("keeps a reply's plan in order, refuses an id planned twice before it shows, and forgets the plan at the next reply", () => {
    const store = new WorkspaceSessionStore();
    const part = (id: string) => ({ id, title: id, shows: `${id} box` });
    expect(store.planParts("s", [part("a"), part("b")])).toBeUndefined();
    expect(store.planParts("s", [part("b")])).toContain("b is already planned and not shown yet");
    expect(store.markPartShown("s", "a")).toBe(true);
    expect(store.markPartShown("s", "a")).toBe(false);
    expect(store.unshownParts("s").map((p) => p.id)).toEqual(["b"]);
    // A shown part may be planned again, to rebuild its box.
    expect(store.planParts("s", [part("a")])).toBeUndefined();
    expect(store.plannedParts("s").map((p) => p.id)).toEqual(["b", "a"]);
    store.startReply("s");
    expect(store.plannedParts("s")).toEqual([]);
  });

  it("answers a wait for a part at once when it is built, when the builder builds it, on timeout, on abort, and for an unplanned id", async () => {
    const store = new WorkspaceSessionStore();
    const part = (id: string) => ({ id, title: id, shows: `${id} box` });
    store.planParts("s", [part("a"), part("b"), part("c"), part("d")]);
    store.markPartsBuilt("s", ["a", "notes"]);
    await expect(store.waitForPartBuilt("s", "a", 1000)).resolves.toBe("built");
    const b = store.waitForPartBuilt("s", "b", 1000);
    store.markPartsBuilt("s", ["b"]);
    await expect(b).resolves.toBe("built");
    await expect(store.waitForPartBuilt("s", "c", 10)).resolves.toBe("timeout");
    const stop = new AbortController();
    const d = store.waitForPartBuilt("s", "d", 1000, stop.signal);
    stop.abort();
    await expect(d).resolves.toBe("cancelled");
    await expect(store.waitForPartBuilt("s", "zzz", 1000)).resolves.toBe("cancelled");
  });

  it("asks the voice's page to end a part wait before its speech runs out, and ignores the answer once the part is built", async () => {
    const store = new WorkspaceSessionStore();
    const voice: WorkspaceUiCommand[] = [], builder: WorkspaceUiCommand[] = [];
    store.subscribe("s", (cmd) => voice.push(cmd));
    store.subscribe("s", (cmd) => builder.push(cmd), "builder");
    store.planParts("s", [{ id: "a", title: "A", shows: "a box" }, { id: "b", title: "B", shows: "b box" }, { id: "c", title: "C", shows: "c box" }]);
    const a = store.waitForPartBuilt("s", "a", 1000);
    const asked = voice.find((cmd) => cmd.type === "part_waiting");
    expect(asked).toMatchObject({ type: "part_waiting", id: "a" });
    expect(builder.some((cmd) => cmd.type === "part_waiting")).toBe(false);
    expect(store.receiveScene((asked as { requestId: string }).requestId, { status: "voice_needs_words" })).toBe(true);
    await expect(a).resolves.toBe("voice_needs_words");
    const b = store.waitForPartBuilt("s", "b", 1000);
    const askedB = voice.filter((cmd) => cmd.type === "part_waiting")[1] as { requestId: string };
    store.markPartsBuilt("s", ["b"]);
    await expect(b).resolves.toBe("built");
    expect(store.receiveScene(askedB.requestId, { status: "voice_needs_words" })).toBe(false);
    const c = store.waitForPartBuilt("s", "c", 1000);
    const askedC = voice.filter((cmd) => cmd.type === "part_waiting")[2] as { requestId: string };
    store.receiveScene(askedC.requestId, { status: "interrupted" });
    await expect(c).resolves.toBe("cancelled");
  });

  it("stamps each board change it sends with a rising version, across the voice's and the builder's streams", () => {
    const store = new WorkspaceSessionStore();
    const versions: (number | undefined)[] = [];
    const take = (cmd: WorkspaceUiCommand) => { if (cmd.type === "set_canvas") versions.push(cmd.version); };
    store.subscribe("s", take);
    store.subscribe("s", take, "builder");
    store.applyCommand("s", { type: "set_canvas", canvas: EMPTY_CANVAS }, "builder");
    store.applyCommand("s", { type: "set_canvas", canvas: EMPTY_CANVAS }, "voice");
    store.applyCommand("s", { type: "set_canvas", canvas: EMPTY_CANVAS }, "builder");
    expect(versions).toHaveLength(3);
    expect(versions[0]! < versions[1]! && versions[1]! < versions[2]!).toBe(true);
  });
});
