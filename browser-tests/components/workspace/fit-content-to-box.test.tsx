import { describe, expect, it } from "vitest";
import { render } from "vitest-browser-react";
import { FitContentToBox } from "@/components/workspace/fit-content-to-box";

/** Waits until `read` returns the same value twice, 100 ms apart: the fit and the centring settle over a few frames. */
async function settled<T>(read: () => T): Promise<T> {
  let last = read();
  for (let i = 0; i < 30; i++) {
    await new Promise((resolve) => setTimeout(resolve, 100));
    const next = read();
    if (JSON.stringify(next) === JSON.stringify(last)) return next;
    last = next;
  }
  return last;
}

function Box({ children }: { children: React.ReactNode }) {
  return <section style={{ width: 1200, height: 500, display: "flex", flexDirection: "column" }}><FitContentToBox centred>{children}</FitContentToBox></section>;
}

const cards = (n: number) => Array.from({ length: n }, (_, i) => <div key={i} style={{ width: 140, height: 60, background: "#1d2b22" }}>Card {i}</div>);

describe("FitContentToBox centres what a box draws (owner, 2026-12-11)", () => {
  it("moves cards drawn at the left of a wide box to its middle", async () => {
    const screen = await render(<Box><div style={{ display: "flex", gap: 12 }}>{cards(3)}</div></Box>);
    const body = screen.container.querySelector<HTMLElement>("[data-canvas-body]")!;
    const slack = await settled(() => {
      const box = body.getBoundingClientRect();
      const drawn = [...body.querySelectorAll<HTMLElement>("[style*='background']")].map((el) => el.getBoundingClientRect());
      return { left: Math.round(Math.min(...drawn.map((r) => r.left)) - box.left), right: Math.round(box.right - Math.max(...drawn.map((r) => r.right))) };
    });
    expect(Math.abs(slack.left - slack.right), JSON.stringify(slack)).toBeLessThanOrEqual(14);
    expect(body.scrollWidth, "moving it must not make the box scroll sideways").toBeLessThanOrEqual(body.clientWidth + 1);
  });

  it("ends centred when cards are added while it is still gliding", async () => {
    const screen = await render(<Box><div style={{ display: "flex", gap: 12 }}>{cards(2)}</div></Box>);
    await new Promise((resolve) => setTimeout(resolve, 80));
    await screen.rerender(<Box><div style={{ display: "flex", gap: 12 }}>{cards(5)}</div></Box>);
    const body = screen.container.querySelector<HTMLElement>("[data-canvas-body]")!;
    const slack = await settled(() => {
      const box = body.getBoundingClientRect();
      const drawn = [...body.querySelectorAll<HTMLElement>("[style*='background']")].map((el) => el.getBoundingClientRect());
      return { left: Math.round(Math.min(...drawn.map((r) => r.left)) - box.left), right: Math.round(box.right - Math.max(...drawn.map((r) => r.right))) };
    });
    expect(Math.abs(slack.left - slack.right), JSON.stringify(slack)).toBeLessThanOrEqual(14);
  });

  it("leaves content that spans the box where it is", async () => {
    const screen = await render(<Box><div style={{ background: "#1d2b22", height: 80 }}>A full-width row</div></Box>);
    const body = screen.container.querySelector<HTMLElement>("[data-canvas-body]")!;
    expect(await settled(() => body.dataset.centreShift ?? "0")).toBe("0");
  });
});
