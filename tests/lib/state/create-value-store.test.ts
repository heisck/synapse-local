// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createValueStore, sameFields, useStoreValue } from "@/lib/state/create-value-store";

describe("createValueStore", () => {
  it("takes a value or an update from the current one", () => {
    const store = createValueStore(1);
    store.set(2);
    store.set((n) => n * 10);
    expect(store.get()).toBe(20);
  });

  it("stays quiet when the new value is the same, and after a listener stops", () => {
    const store = createValueStore({ a: 1, b: "x" }, sameFields);
    const listener = vi.fn();
    const stop = store.subscribe(listener);
    store.set({ a: 1, b: "x" });
    expect(listener).not.toHaveBeenCalled();
    store.set({ a: 2, b: "x" });
    expect(listener).toHaveBeenCalledTimes(1);
    stop();
    store.set({ a: 3, b: "x" });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe("useStoreValue", () => {
  it("re-renders a reader only when the value it selects changes", () => {
    const store = createValueStore({ text: "", word: -1 }, sameFields);
    let renders = 0;
    const { result } = renderHook(() => {
      renders++;
      return useStoreValue(store, (value) => value.text !== "");
    });
    expect(result.current).toBe(false);
    act(() => store.set((value) => ({ ...value, text: "One" })));
    act(() => store.set((value) => ({ ...value, text: "One two" })));
    act(() => store.set((value) => ({ ...value, word: 1 })));
    expect(result.current).toBe(true);
    expect(renders).toBe(2);
  });
});
