// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PAGE_HEARTBEAT_MS, usePageHeartbeat } from "@/hooks/use-page-heartbeat";

describe("usePageHeartbeat", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("checks in at once, then once a minute, and stops when the page goes", () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetchMock);
    const { unmount } = renderHook(() => usePageHeartbeat());
    expect(fetchMock).toHaveBeenCalledWith("/api/app/heartbeat", { method: "POST" });
    vi.advanceTimersByTime(PAGE_HEARTBEAT_MS * 2);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    unmount();
    vi.advanceTimersByTime(PAGE_HEARTBEAT_MS * 2);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("warns instead of throwing when the server can't be reached", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("connection refused")));
    renderHook(() => usePageHeartbeat());
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith("[Heartbeat] could not reach the local server", { error: "connection refused" }));
  });
});
