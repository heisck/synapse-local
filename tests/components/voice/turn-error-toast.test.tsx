// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { TurnErrorToast } from "@/components/voice/turn-error-toast";

describe("TurnErrorToast", () => {
  it("shows a limit as an alert with the full message as its tooltip, and closes on Dismiss", () => {
    const onClose = vi.fn();
    render(<TurnErrorToast notice={{ text: "Your Codex account hit its usage limit.", limit: true }} detail="full provider message" onClose={onClose} />);
    const toast = screen.getByRole("alert");
    expect(toast.textContent).toContain("Your Codex account hit its usage limit.");
    expect(toast.getAttribute("data-limit")).toBe("true");
    expect(toast.getAttribute("title")).toBe("full provider message");
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("marks other failures as not a limit and leaves the page once the notice clears", async () => {
    const { rerender } = render(<TurnErrorToast notice={{ text: "Voice reply failed.", limit: false }} onClose={vi.fn()} />);
    expect(screen.getByRole("alert").hasAttribute("data-limit")).toBe(false);
    rerender(<TurnErrorToast notice={null} onClose={vi.fn()} />);
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
  });
});
