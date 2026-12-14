// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearLocalTurns, HISTORY_CLEARED_EVENT, historyKeyFor, readLocalTurns } from "@/lib/conversation/local-turn-history";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("readLocalTurns", () => {
  it("returns saved turns and drops malformed entries", () => {
    localStorage.setItem("h", JSON.stringify([{ userText: "Hi", assistantText: "Hello" }, { userText: 3 }, null]));
    expect(readLocalTurns("h")).toEqual([{ userText: "Hi", assistantText: "Hello" }]);
  });

  it("returns no turns and warns for corrupt storage", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    localStorage.setItem("h", "{corrupt");
    expect(readLocalTurns("h")).toEqual([]);
    expect(warn).toHaveBeenCalled();
  });
});

describe("clearLocalTurns", () => {
  it("deletes one workstation's turns and tells an open voice screen which key emptied", () => {
    const key = historyKeyFor("ws-1");
    localStorage.setItem(key, JSON.stringify([{ userText: "Hi", assistantText: "Hello" }]));
    localStorage.setItem(historyKeyFor(null), "[]");
    const heard: unknown[] = [];
    const onCleared = (event: Event) => heard.push((event as CustomEvent).detail);
    window.addEventListener(HISTORY_CLEARED_EVENT, onCleared);
    expect(clearLocalTurns(key)).toBe(true);
    window.removeEventListener(HISTORY_CLEARED_EVENT, onCleared);
    expect(readLocalTurns(key)).toEqual([]);
    expect(localStorage.getItem(historyKeyFor(null))).toBe("[]");
    expect(heard).toEqual([key]);
  });

  it("reports failure with the cause when storage refuses", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(localStorage, "removeItem").mockImplementation(() => { throw new Error("denied"); });
    expect(clearLocalTurns("h")).toBe(false);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("[LocalTurnHistory]"), expect.any(Error));
  });
});
