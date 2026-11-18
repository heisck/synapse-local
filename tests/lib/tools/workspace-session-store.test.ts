import { describe, expect, it } from "vitest";
import { WorkspaceSessionStore } from "@/lib/tools/workspace-session-store";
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
