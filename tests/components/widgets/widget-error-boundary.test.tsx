// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { WidgetErrorBoundary } from "@/components/widgets/widget-error-boundary";

function Fragile({ value }: { value: number }) {
  if (value < 0) throw new Error(`negative ${value}`);
  return <p>value {value}</p>;
}

describe("WidgetErrorBoundary", () => {
  it("shows the cause for the measurement, and tries again when the props change", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { container, rerender } = render(<WidgetErrorBoundary label="Chart" resetKey="-1"><Fragile value={-1} /></WidgetErrorBoundary>);
    expect(container.querySelector("[data-widget-error]")?.getAttribute("data-widget-error")).toBe("Chart failed to draw: negative -1");
    rerender(<WidgetErrorBoundary label="Chart" resetKey="2"><Fragile value={2} /></WidgetErrorBoundary>);
    expect(container.querySelector("[data-widget-error]")).toBeNull();
    expect(container.textContent).toBe("value 2");
    error.mockRestore();
  });

  it("shows the box's words under the error, so the learner still has the content", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { container } = render(<WidgetErrorBoundary label="Widget lab" fallbackText="Push and pop · 3 · 7"><Fragile value={-1} /></WidgetErrorBoundary>);
    expect(container.querySelector("[data-widget-error]")).not.toBeNull();
    expect(container.querySelector("[data-box-text]")?.textContent).toBe("Push and pop · 3 · 7");
    error.mockRestore();
  });

  it("keeps the error while the props stay the same", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { container, rerender } = render(<WidgetErrorBoundary label="Chart" resetKey="-1"><Fragile value={-1} /></WidgetErrorBoundary>);
    rerender(<WidgetErrorBoundary label="Chart" resetKey="-1"><Fragile value={-1} /></WidgetErrorBoundary>);
    expect(container.querySelector("[data-widget-error]")).not.toBeNull();
    error.mockRestore();
  });
});
