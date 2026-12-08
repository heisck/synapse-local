import { describe, expect, it, vi } from "vitest";
import { createStateStore } from "@json-render/core";
import { createWidgetActionHandlers } from "@/lib/widgets/widget-actions";

const setup = (state: Record<string, unknown>) => {
  const store = createStateStore(state);
  const tell = vi.fn();
  return { store, tell, actions: createWidgetActionHandlers(store, tell) };
};

describe("createWidgetActionHandlers", () => {
  it("pops the last item and shifts the first", () => {
    const { store, actions } = setup({ stack: [1, 2, 3] });
    actions.popState({ statePath: "/stack" });
    expect(store.get("/stack")).toEqual([1, 2]);
    actions.shiftState({ statePath: "/stack" });
    expect(store.get("/stack")).toEqual([2]);
  });

  it("pops an empty list without failing", () => {
    const { store, actions } = setup({ stack: [] });
    actions.popState({ statePath: "/stack" });
    expect(store.get("/stack")).toEqual([]);
  });

  it("increments a number, starting a missing one from 0", () => {
    const { store, actions } = setup({ count: 2 });
    actions.incrementState({ statePath: "/count", by: 3 });
    expect(store.get("/count")).toBe(5);
    actions.incrementState({ statePath: "/fresh" });
    expect(store.get("/fresh")).toBe(1);
  });

  it("ignores bad params with a warning instead of throwing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const { store, actions, tell } = setup({ text: "abc" });
    actions.popState({ statePath: "/text" });
    actions.popState(undefined);
    actions.incrementState({ statePath: "/text" });
    actions.tell_tutor({ message: "   " });
    expect(store.get("/text")).toBe("abc");
    expect(tell).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(4);
    warn.mockRestore();
  });

  it("passes the learner's message to the tutor", () => {
    const { actions, tell } = setup({});
    actions.tell_tutor({ message: " I popped 3 " });
    expect(tell).toHaveBeenCalledWith("I popped 3");
  });
});
