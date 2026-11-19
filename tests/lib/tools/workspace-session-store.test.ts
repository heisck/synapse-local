import { afterEach, describe, expect, it, vi } from "vitest";
import { MEASUREMENT_TIMEOUT_MS, WorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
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
});
