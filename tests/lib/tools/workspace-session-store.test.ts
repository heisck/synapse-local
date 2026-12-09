import { afterEach, describe, expect, it, vi } from "vitest";
import { getSharedWorkspaceSessionStore, MEASUREMENT_TIMEOUT_MS, WorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
import type { WorkspaceUiCommand } from "@/lib/tools/workspace-tools";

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

  it("refuses a scene for an unknown request and times out when the browser never answers", async () => {
    vi.useFakeTimers();
    const store = new WorkspaceSessionStore();
    store.subscribe("tab-1", () => {});
    expect(store.receiveScene("made-up", { status: "measured" })).toBe(false);
    const pending = store.inspectScene("tab-1");
    await vi.advanceTimersByTimeAsync(MEASUREMENT_TIMEOUT_MS);
    expect(await pending).toEqual({ status: "measurement_timeout" });
  });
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
