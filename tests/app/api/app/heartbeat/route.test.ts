import { beforeEach, describe, expect, it, vi } from "vitest";

describe("/api/app/heartbeat", () => {
  beforeEach(() => vi.resetModules());

  it("reports no page until one checks in, then how long ago it did", async () => {
    vi.useFakeTimers({ now: 1_000_000 });
    try {
      const route = await import("@/app/api/app/heartbeat/route");
      expect(await route.GET().json()).toEqual({ idleMs: null });
      expect(route.POST().status).toBe(204);
      vi.advanceTimersByTime(90_000);
      expect(await route.GET().json()).toEqual({ idleMs: 90_000 });
    } finally {
      vi.useRealTimers();
    }
  });
});
