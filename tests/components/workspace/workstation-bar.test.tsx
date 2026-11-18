// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WorkstationBar } from "@/components/workspace/workstation-bar";
import type { WorkstationRecord } from "@/lib/workstations/workstation-store";

const WS_LIST: WorkstationRecord[] = [
  {
    id: "ws-1",
    name: "Physiology II",
    filePath: "/home/user/phys.pdf",
    format: "pdf",
    fingerprint: "a".repeat(64),
    pageCount: 40,
    currentPage: 12,
    active: true,
    createdAt: "2026-11-18T00:00:00Z",
    lastOpenedAt: "2026-11-18T00:00:00Z",
  },
  {
    id: "ws-2",
    name: "Neuroscience",
    filePath: "/home/user/neuro.pdf",
    format: "pdf",
    fingerprint: "b".repeat(64),
    pageCount: 20,
    currentPage: 1,
    active: false,
    createdAt: "2026-11-18T00:00:00Z",
    lastOpenedAt: "2026-11-18T00:00:00Z",
  },
];

describe("WorkstationBar", () => {
  it("adds local file paths, surfaces errors, switches active workstation, and removes references", async () => {
    const onAdd = vi
      .fn()
      .mockRejectedValueOnce(new Error("File path must be an absolute path"))
      .mockResolvedValueOnce(undefined);
    const onActivate = vi.fn(async () => {});
    const onRemove = vi.fn(async () => {});

    render(
      <WorkstationBar
        workstations={WS_LIST}
        activeId="ws-1"
        onAdd={onAdd}
        onActivate={onActivate}
        onRemove={onRemove}
      />,
    );

    const input = screen.getByLabelText("Local document path");
    fireEvent.change(input, { target: { value: "relative.pdf" } });
    fireEvent.click(screen.getByRole("button", { name: "Open" }));

    await waitFor(() => expect(screen.getByText(/absolute path/i)).toBeTruthy());

    fireEvent.change(input, { target: { value: "/home/user/new.pdf" } });
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    await waitFor(() => expect(onAdd).toHaveBeenCalledWith("/home/user/new.pdf"));

    fireEvent.click(screen.getByText("Neuroscience"));
    expect(onActivate).toHaveBeenCalledWith("ws-2");

    fireEvent.click(screen.getByRole("button", { name: "Remove Physiology II" }));
    expect(onRemove).toHaveBeenCalledWith("ws-1");
  });
});
