// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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

    expect(screen.getByText("5 / 20")).toBeTruthy();
    expect(screen.getByText("Reading slide…")).toBeTruthy();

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
    await waitFor(() => expect(screen.getByText(/digital-crop · 1 parts/)).toBeTruthy());
    expect(screen.getByTestId("focused-element-box")).toBeTruthy();
    expect(screen.getByText("Screen shared")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Next page" }));
    expect(onPageChange).toHaveBeenCalledWith(13);

    fireEvent.click(screen.getByRole("button", { name: "Reset zoom" }));
    expect(onViewportChange).toHaveBeenCalledWith({ reset: true });
  });
});
