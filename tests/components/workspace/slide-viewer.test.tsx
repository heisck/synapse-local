// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SlideViewer } from "@/components/workspace/slide-viewer";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";

const WS: WorkstationRecord = {
  id: "ws-1",
  name: "Physiology II",
  filePath: "/home/user/phys.pdf",
  format: "pdf",
  fingerprint: "a".repeat(64),
  pageCount: 20,
  currentPage: 5,
  active: true,
  createdAt: "2026-11-18T00:00:00Z",
  lastOpenedAt: "2026-11-18T00:00:00Z",
};

describe("SlideViewer", () => {
  it("renders active page, readiness badge, focused element box, and aborts superseded page requests", async () => {
    let abortedFirst = false;
    const fetchImpl = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith("/pages/5")) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            abortedFirst = true;
            reject(new DOMException("Aborted", "AbortError"));
          });
        });
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            analysis: {
              page: 12,
              mode: "digital-crop",
              elements: [{ id: "example_1", type: "example", text: "Example 1", box: { x: 0.1, y: 0.4, width: 0.5, height: 0.2 } }],
            },
          }),
          { status: 200 },
        ),
      );
    }) as unknown as typeof fetch;

    const onPageChange = vi.fn();
    const onViewportChange = vi.fn();

    const { rerender } = render(
      <SlideViewer
        workstation={WS}
        page={5}
        zoom={1}
        panX={0}
        panY={0}
        fetchImpl={fetchImpl}
        onPageChange={onPageChange}
        onViewportChange={onViewportChange}
      />,
    );

    expect(screen.getByLabelText(/page 5 of 20/)).toBeTruthy();
    expect(screen.getByTestId("slide-viewer").dataset.status).toBe("loading");
    // Only the page: no document name, crop counter or status labels on screen.
    expect(screen.queryByText("Physiology II")).toBeNull();
    expect(screen.queryByText("Reading slide…")).toBeNull();

    rerender(
      <SlideViewer
        workstation={WS}
        page={12}
        zoom={2}
        panX={0.1}
        panY={-0.1}
        focusElementId="example_1"
        focusBox={{ x: 0.1, y: 0.4, width: 0.5, height: 0.2 }}
        screenSharingEnabled
        fetchImpl={fetchImpl}
        onPageChange={onPageChange}
        onViewportChange={onViewportChange}
      />,
    );

    expect(abortedFirst).toBe(true);
    await waitFor(() => expect(screen.getByTestId("slide-viewer").dataset.status).toBe("ready"));
    expect(screen.getByTestId("slide-viewer").dataset.parts).toBe("1");
    expect(screen.queryByText(/digital-crop/)).toBeNull();
    expect(screen.getByTestId("focused-element-box")).toBeTruthy();
    expect(screen.getByTestId("slide-viewer").dataset.screenShared).toBe("true");

    // No control bar: the teacher turns pages; the learner uses keys, wheel and double-click.
    expect(screen.queryByTestId("slide-toolbar")).toBeNull();
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    const pageViewport = screen.getByTestId("slide-viewer").querySelector<HTMLElement>("[data-page-viewport]")!;
    fireEvent.keyDown(pageViewport, { key: "ArrowRight" });
    expect(onPageChange).toHaveBeenCalledWith(13);
    fireEvent.keyDown(pageViewport, { key: "ArrowLeft" });
    expect(onPageChange).toHaveBeenCalledWith(11);

    fireEvent.doubleClick(pageViewport);
    expect(onViewportChange).toHaveBeenCalledWith({ reset: true });
  });

  it("keeps the user's scroll position on a resize but obeys a new scroll-to-bottom request", async () => {
    let resize = () => {};
    let viewerWidth = 400;
    vi.stubGlobal("ResizeObserver", class { constructor(cb: () => void) { resize = cb; } observe() {} disconnect() {} });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get() { return viewerWidth; } });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get() { return 300; } });
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({
      analysis: { page: 5, mode: "digital-crop", size: { width: 600, height: 900 }, elements: [] },
    }))) as unknown as typeof fetch;
    const view = (scrollRequest?: { edge: "top" | "bottom" }) =>
      <SlideViewer workstation={WS} page={5} mode="fill" zoom={1} panX={0} panY={0} scrollRequest={scrollRequest} fetchImpl={fetchImpl} />;
    try {
      const { rerender } = render(view());
      const viewer = await waitFor(() => {
        const el = document.querySelector<HTMLElement>("[data-page-viewport]");
        if (!el || !(el.firstElementChild as HTMLElement).style.height) throw new Error("not laid out");
        return el;
      });
      Object.defineProperty(viewer, "scrollHeight", { configurable: true, value: 600 });
      viewer.scrollTop = 123; // the user scrolled to the middle
      viewerWidth = 380; // the window narrows, so the filled page shrinks
      act(() => resize());
      expect((viewer.firstElementChild as HTMLElement).style.width).toBe("380px");
      expect(viewer.scrollTop).toBe(123);

      rerender(view({ edge: "bottom" }));
      expect(viewer.scrollTop).toBe(600);
    } finally {
      vi.unstubAllGlobals();
      delete (HTMLElement.prototype as { clientWidth?: number }).clientWidth;
      delete (HTMLElement.prototype as { clientHeight?: number }).clientHeight;
    }
  });
});

